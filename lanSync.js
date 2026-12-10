/**
 * El móvil en la red de casa.
 *
 * ## Qué hace
 *
 * Mientras SharkReader está abierto, escucha en la wifi de casa para que
 * SharkReader de Android se ponga al día con él: posición de lectura,
 * subrayados y notas, en los dos sentidos. Sin cuenta, sin nube y sin servidor
 * WebDAV de por medio.
 *
 * El móvil es el que pregunta —al abrir la app, al abrir un libro y al
 * cerrarlo—, porque es el que va y viene. Aquí solo hay que contestar:
 *
 *  - `GET  /<clave>/hola`                   quién soy
 *  - `GET  /<clave>/sharkreader_sync.json`  la biblioteca, en backup portable
 *  - `PUT  /<clave>/sharkreader_sync.json`  la del móvil ya fusionada: se aplica
 *
 * Es el mismo formato y la misma fusión (`mergeBackupData`) que la carpeta de
 * sync y el WebDAV, así que no hay un protocolo nuevo que mantener.
 *
 * ## Por qué pasa por la ventana
 *
 * La biblioteca vive en el estado de React de la ventana, no aquí. Cada petición
 * se manda a la ventana (`lan-sync-request`) y se espera su respuesta
 * (`lan-sync-respond`). Si la ventana no contesta en unos segundos, se responde
 * con error y el móvil lo intentará la próxima vez.
 *
 * ## Seguridad
 *
 * - Apagado por defecto. Se enciende en Ajustes.
 * - La dirección lleva una clave aleatoria que se guarda entre sesiones, para
 *   que el emparejado no haya que repetirlo. Sin la clave, todo es 404.
 * - Solo direcciones de red local: una petición desde una IP pública se rechaza
 *   aunque el router dejara pasar el puerto.
 */

const http = require('http');
const dgram = require('dgram');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PUERTO = 47321;
const FICHERO = 'sharkreader_sync.json';
const ESPERA_VENTANA_MS = 15000;
const MAXIMO_CUERPO = 64 * 1024 * 1024;
const ALFABETO = 'abcdefghjkmnpqrstuvwxyz23456789';

const nuevaClave = () => Array.from(crypto.randomBytes(6), (b) => ALFABETO[b % ALFABETO.length]).join('');

/** ¿Viene de la red local? IPv4 privadas, enlace local y el propio equipo. */
const esLocal = (direccion = '') => {
    const ip = direccion.replace(/^::ffff:/, '');
    return ip === '127.0.0.1' || ip === '::1'
        || /^10\./.test(ip)
        || /^192\.168\./.test(ip)
        || /^172\.(1[6-9]|2\d|3[01])\./.test(ip)
        || /^169\.254\./.test(ip)
        || /^f[cd][0-9a-f]{2}:/i.test(ip)
        || /^fe80:/i.test(ip);
};

/**
 * Por nombre y subred, cuando no se puede preguntar al sistema.
 *
 * En Windows los adaptadores virtuales se llaman «Ethernet 3» igual que los de
 * verdad, así que el nombre no basta: se penalizan también las subredes que usan
 * por defecto VirtualBox (192.168.56) y docker-machine (192.168.99).
 */
const ipPorHeuristica = () => {
    const candidatas = [];
    for (const [nombre, direcciones] of Object.entries(os.networkInterfaces())) {
        for (const d of direcciones || []) {
            if (d.family !== 'IPv4' || d.internal || !esLocal(d.address)) continue;
            const virtual = /virtual|vbox|vmware|vethernet|wsl|hyper-v|docker|tailscale|zerotier/i.test(nombre)
                || /^192\.168\.(56|99)\./.test(d.address);
            candidatas.push({ ip: d.address, peso: virtual ? 10 : 0 });
        }
    }
    candidatas.sort((a, b) => a.peso - b.peso);
    return candidatas[0]?.ip || null;
};

/**
 * La IPv4 de la red local que ve el móvil.
 *
 * Se le pregunta al sistema por qué interfaz saldría hacia internet: «conectar»
 * un socket UDP no envía nada, solo elige ruta, y la interfaz de la ruta por
 * defecto es la de la wifi o el cable de casa, no la de una máquina virtual.
 */
const ipLocal = () => new Promise((resolver) => {
    const socket = dgram.createSocket('udp4');
    const terminar = (ip) => {
        try { socket.close(); } catch { /* ya cerrado */ }
        resolver(ip && esLocal(ip) ? ip : ipPorHeuristica());
    };
    socket.on('error', () => terminar(null));
    try {
        socket.connect(53, '1.1.1.1', () => {
            try { terminar(socket.address().address); } catch { terminar(null); }
        });
    } catch {
        terminar(null);
    }
});

/**
 * @param {Object} opciones
 * @param {string} opciones.carpetaDatos `app.getPath('userData')`
 * @param {(canal: string, datos: Object) => boolean} opciones.enviarAVentana
 */
function createLanSync({ carpetaDatos, enviarAVentana }) {
    const rutaAjustes = path.join(carpetaDatos, 'lan-sync.json');
    let ajustes = { activo: false, clave: null, id: null };
    try {
        ajustes = { ...ajustes, ...JSON.parse(fs.readFileSync(rutaAjustes, 'utf8')) };
    } catch {
        // Primera vez: no hay ajustes guardados.
    }
    if (!ajustes.clave) ajustes.clave = nuevaClave();
    if (!ajustes.id) ajustes.id = crypto.randomUUID();

    const guardar = () => {
        try { fs.writeFileSync(rutaAjustes, JSON.stringify(ajustes)); } catch { /* sin disco no hay nada que hacer */ }
    };
    guardar();

    let servidor = null;
    let puerto = null;
    const pendientes = new Map();

    const pedirAVentana = (tipo, cuerpo) => new Promise((resolver, rechazar) => {
        const id = crypto.randomUUID();
        const temporizador = setTimeout(() => {
            pendientes.delete(id);
            rechazar(new Error('La ventana no ha respondido.'));
        }, ESPERA_VENTANA_MS);
        pendientes.set(id, { resolver, rechazar, temporizador });
        if (!enviarAVentana('lan-sync-request', { id, tipo, cuerpo })) {
            clearTimeout(temporizador);
            pendientes.delete(id);
            rechazar(new Error('SharkReader no tiene la biblioteca abierta.'));
        }
    });

    const responder = (res, estado, cuerpo, tipo = 'application/json; charset=utf-8') => {
        res.writeHead(estado, {
            'Content-Type': tipo,
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': '*',
        });
        res.end(cuerpo);
    };

    const leerCuerpo = (req) => new Promise((resolver, rechazar) => {
        const trozos = [];
        let total = 0;
        req.on('data', (trozo) => {
            total += trozo.length;
            if (total > MAXIMO_CUERPO) {
                rechazar(new Error('Demasiado grande.'));
                req.destroy();
                return;
            }
            trozos.push(trozo);
        });
        req.on('end', () => resolver(Buffer.concat(trozos).toString('utf8')));
        req.on('error', rechazar);
    });

    // Freno a quien prueba claves: tras FALLOS_MAX intentos con clave mala desde una
    // misma dirección, se le contesta 429 durante BLOQUEO_MS.
    const FALLOS_MAX = 20;
    const BLOQUEO_MS = 10 * 60 * 1000;
    const fallos = new Map(); // ip → { n, desde }
    const bloqueado = (ip) => {
        const f = fallos.get(ip);
        if (!f) return false;
        if (Date.now() - f.desde > BLOQUEO_MS) { fallos.delete(ip); return false; }
        return f.n >= FALLOS_MAX;
    };
    const apuntarFallo = (ip) => {
        const f = fallos.get(ip);
        if (!f || Date.now() - f.desde > BLOQUEO_MS) fallos.set(ip, { n: 1, desde: Date.now() });
        else f.n += 1;
        if (fallos.size > 1000) fallos.clear();
    };

    const atender = async (req, res) => {
        const ip = req.socket.remoteAddress || '';
        if (!esLocal(ip)) return responder(res, 403, '{"error":"Solo desde la red local."}');
        if (bloqueado(ip)) return responder(res, 429, '{"error":"Demasiados intentos."}');

        let ruta;
        try {
            ruta = decodeURI((req.url || '').split('?')[0]).replace(/\/+$/, '');
        } catch {
            return responder(res, 400, '{"error":"Dirección no válida."}');
        }
        const prefijo = `/${ajustes.clave}`;
        if (ruta !== prefijo && !ruta.startsWith(`${prefijo}/`)) {
            apuntarFallo(ip);
            return responder(res, 404, '{"error":"No encontrado."}');
        }
        const resto = ruta.slice(prefijo.length);

        try {
            if (req.method === 'GET' && (resto === '/hola' || resto === '')) {
                return responder(res, 200, JSON.stringify({ app: 'SharkReader', nombre: os.hostname(), id: ajustes.id }));
            }
            if (resto === `/${FICHERO}` && req.method === 'GET') {
                const { contenido } = await pedirAVentana('leer');
                return responder(res, 200, contenido);
            }
            if (resto === `/${FICHERO}` && (req.method === 'PUT' || req.method === 'POST')) {
                const cuerpo = await leerCuerpo(req);
                const { aplicados } = await pedirAVentana('escribir', cuerpo);
                return responder(res, 200, JSON.stringify({ ok: true, aplicados: aplicados || 0 }));
            }
            return responder(res, 404, '{"error":"No encontrado."}');
        } catch (error) {
            return responder(res, 503, JSON.stringify({ error: error.message }));
        }
    };

    const arrancar = () => new Promise((resolver) => {
        if (servidor) { resolver(true); return; }
        const intentar = (p) => {
            const candidato = http.createServer((req, res) => {
                atender(req, res).catch(() => {
                    try { if (!res.headersSent) responder(res, 500, '{"error":"Error interno."}'); else res.end(); } catch { /* conexión cerrada */ }
                });
            });
            candidato.once('error', () => {
                if (p < PUERTO + 10) intentar(p + 1);
                else resolver(false);
            });
            candidato.listen(p, '0.0.0.0', () => {
                servidor = candidato;
                puerto = p;
                resolver(true);
            });
        };
        intentar(PUERTO);
    });

    const parar = () => {
        servidor?.close();
        servidor = null;
        puerto = null;
    };

    const info = async () => {
        const ip = await ipLocal();
        return {
            activo: Boolean(servidor),
            ip,
            puerto,
            clave: ajustes.clave,
            direccion: servidor && ip ? `${ip}:${puerto}/${ajustes.clave}` : null,
        };
    };

    return {
        /** Arranca si quedó encendido la última vez. */
        async iniciarSiToca() {
            if (ajustes.activo) await arrancar();
        },
        async activar(activo) {
            if (activo) {
                const ok = await arrancar();
                ajustes.activo = ok;
                guardar();
                return ok ? info() : { ...(await info()), error: 'puerto' };
            }
            ajustes.activo = false;
            guardar();
            parar();
            return info();
        },
        /** Clave nueva: deja de valer la anterior y hay que volver a emparejar. */
        async nuevaClave() {
            ajustes.clave = nuevaClave();
            guardar();
            return info();
        },
        info,
        /** Respuesta de la ventana a una petición. */
        respuesta(id, resultado) {
            const pendiente = pendientes.get(id);
            if (!pendiente) return;
            clearTimeout(pendiente.temporizador);
            pendientes.delete(id);
            if (resultado?.error) pendiente.rechazar(new Error(resultado.error));
            else pendiente.resolver(resultado || {});
        },
        parar,
    };
}

module.exports = { createLanSync, esLocal };
