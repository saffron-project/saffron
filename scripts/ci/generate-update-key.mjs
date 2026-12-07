#!/usr/bin/env node
import { generateKeyPairSync } from 'node:crypto';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const publicDer = publicKey.export({ format: 'der', type: 'spki' });
const privateDer = privateKey.export({ format: 'der', type: 'pkcs8' });
console.log('UPDATE_SIGNING_PUBLIC_KEY=' + publicDer.toString('base64'));
console.log('UPDATE_SIGNING_PRIVATE_KEY=' + privateDer.toString('base64'));
console.error(
  'Store the private key only in the UPDATE_SIGNING_PRIVATE_KEY GitHub Actions secret. Store the public key in UPDATE_SIGNING_PUBLIC_KEY.',
);
