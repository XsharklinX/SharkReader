import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { esLocal } = require('../lanSync.js');

describe('lanSync: solo la red local', () => {
    it.each(['192.168.1.34', '10.0.0.7', '172.20.1.1', '::ffff:192.168.1.34', '127.0.0.1', 'fe80::1'])('%s es local', (ip) => {
        expect(esLocal(ip)).toBe(true);
    });

    it.each(['8.8.8.8', '172.32.0.1', '81.45.12.3', '::ffff:8.8.8.8'])('%s no es local', (ip) => {
        expect(esLocal(ip)).toBe(false);
    });
});
