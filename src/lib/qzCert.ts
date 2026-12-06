/* ═══════════════════════════════════════════════════════════════════════
   CERTIFICAT & SIGNATURE LOCALE QZ TRAY (Web Crypto API — SHA-512 / RSA)
   Génère localement sur le poste (et conserve dans localStorage) une paire
   de clés RSA-2048 + un certificat X.509 v3 auto-signé valide.
   - Permet à QZ Tray d'identifier StockLite (au lieu d'une requête anonyme)
     et de mémoriser définitivement "Remember this decision".
   - Permet de télécharger `override.crt` pour une confiance totale (sans
     aucune fenêtre d'alerte QZ Tray).
   ═══════════════════════════════════════════════════════════════════════ */

const QZ_IDENTITY_STORAGE_KEY = 'stocklite_qz_identity_v1';

interface StoredQzIdentity {
  certPem: string;
  privateKeyJwk: JsonWebKey;
}

export interface QzIdentity {
  certPem: string;
  signBase64: (toSign: string) => Promise<string>;
}

let cachedIdentityPromise: Promise<QzIdentity> | null = null;

/* ── Minimal ASN.1 DER helpers (X.509 v3) ─────────────────────────────── */

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function derLength(len: number): Uint8Array {
  if (len < 0x80) return new Uint8Array([len]);
  if (len < 0x100) return new Uint8Array([0x81, len]);
  if (len < 0x10000) return new Uint8Array([0x82, (len >> 8) & 0xff, len & 0xff]);
  return new Uint8Array([0x83, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
}

function derTlv(tag: number, content: Uint8Array): Uint8Array {
  return concatBytes(new Uint8Array([tag]), derLength(content.length), content);
}

function derSequence(...items: Uint8Array[]): Uint8Array {
  return derTlv(0x30, concatBytes(...items));
}

function derSet(...items: Uint8Array[]): Uint8Array {
  return derTlv(0x31, concatBytes(...items));
}

function derInteger(bytes: Uint8Array): Uint8Array {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0x00) {
    start++;
  }
  const trimmed = bytes.slice(start);
  const needsZeroPad = trimmed.length > 0 && (trimmed[0] & 0x80) !== 0;
  return derTlv(0x02, needsZeroPad ? concatBytes(new Uint8Array([0x00]), trimmed) : trimmed);
}

function derBitString(bytes: Uint8Array): Uint8Array {
  return derTlv(0x03, concatBytes(new Uint8Array([0x00]), bytes));
}

function derOctetString(bytes: Uint8Array): Uint8Array {
  return derTlv(0x04, bytes);
}

function derUtf8String(value: string): Uint8Array {
  return derTlv(0x0c, new TextEncoder().encode(value));
}

function derUtcTime(date: Date): Uint8Array {
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const yy = String(date.getUTCFullYear() % 100).padStart(2, '0');
  const s =
    yy +
    pad2(date.getUTCMonth() + 1) +
    pad2(date.getUTCDate()) +
    pad2(date.getUTCHours()) +
    pad2(date.getUTCMinutes()) +
    pad2(date.getUTCSeconds()) +
    'Z';
  return derTlv(0x17, new TextEncoder().encode(s));
}

// OID 1.2.840.113549.1.1.13 (sha512WithRSAEncryption) + NULL
const SHA512_WITH_RSA_ALG_ID = new Uint8Array([
  0x30, 0x0d,
  0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0d,
  0x05, 0x00,
]);

// OID 2.5.4.3 (CN)
const OID_CN = new Uint8Array([0x06, 0x03, 0x55, 0x04, 0x03]);
// OID 2.5.4.10 (O)
const OID_O = new Uint8Array([0x06, 0x03, 0x55, 0x04, 0x0a]);
// OID 2.5.29.19 (basicConstraints)
const OID_BASIC_CONSTRAINTS = new Uint8Array([0x06, 0x03, 0x55, 0x1d, 0x13]);

function buildRdnName(org: string, commonName: string): Uint8Array {
  const rdnO = derSet(derSequence(OID_O, derUtf8String(org)));
  const rdnCn = derSet(derSequence(OID_CN, derUtf8String(commonName)));
  return derSequence(rdnO, rdnCn);
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function derToPem(der: Uint8Array, label: string): string {
  const b64 = toBase64(der);
  const lines = b64.match(/.{1,64}/g) ?? [b64];
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}

async function generateSelfSignedQzIdentity(): Promise<StoredQzIdentity> {
  const subtle = window.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API non disponible dans ce navigateur.');
  }

  const keyPair = await subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([0x01, 0x00, 0x01]),
      hash: 'SHA-512',
    },
    true,
    ['sign', 'verify'],
  );

  const spkiBuffer = await subtle.exportKey('spki', keyPair.publicKey);
  const spkiBytes = new Uint8Array(spkiBuffer);

  // Version v3 (2) wrapped in context-specific [0] EXPLICIT
  const version = derTlv(0xa0, derInteger(new Uint8Array([0x02])));

  // Positive 12-byte random serial number
  const serialRaw = new Uint8Array(12);
  window.crypto.getRandomValues(serialRaw);
  serialRaw[0] = (serialRaw[0] & 0x7f) | 0x01;
  const serialNumber = derInteger(serialRaw);

  const hostLabel =
    typeof window !== 'undefined' && window.location?.hostname
      ? `StockLite POS (${window.location.hostname})`
      : 'StockLite POS';
  const name = buildRdnName('StockLite', hostLabel);

  // Valid from yesterday to +10 years (capped at 2049 for UTCTime compliance)
  const now = new Date();
  const notBefore = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const notAfterYear = Math.min(2049, now.getUTCFullYear() + 10);
  const notAfter = new Date(Date.UTC(notAfterYear, now.getUTCMonth(), now.getUTCDate(), 23, 59, 59));
  const validity = derSequence(derUtcTime(notBefore), derUtcTime(notAfter));

  // BasicConstraints extension: critical = TRUE, cA = TRUE (required for override.crt trust anchor)
  const basicConstraintsExt = derSequence(
    OID_BASIC_CONSTRAINTS,
    new Uint8Array([0x01, 0x01, 0xff]), // BOOLEAN TRUE (critical)
    derOctetString(derSequence(new Uint8Array([0x01, 0x01, 0xff]))), // cA = TRUE
  );
  const extensions = derTlv(0xa3, derSequence(basicConstraintsExt));

  const tbsCertificate = derSequence(
    version,
    serialNumber,
    SHA512_WITH_RSA_ALG_ID,
    name,
    validity,
    name,
    spkiBytes,
    extensions,
  );

  const sigBuffer = await subtle.sign(
    { name: 'RSASSA-PKCS1-v1_5' },
    keyPair.privateKey,
    tbsCertificate.buffer as ArrayBuffer,
  );
  const certDer = derSequence(
    tbsCertificate,
    SHA512_WITH_RSA_ALG_ID,
    derBitString(new Uint8Array(sigBuffer)),
  );

  const certPem = derToPem(certDer, 'CERTIFICATE');
  const privateKeyJwk = await subtle.exportKey('jwk', keyPair.privateKey);

  return { certPem, privateKeyJwk };
}

function loadStoredIdentity(): StoredQzIdentity | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(QZ_IDENTITY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredQzIdentity>;
    if (
      typeof parsed.certPem === 'string' &&
      parsed.certPem.includes('-----BEGIN CERTIFICATE-----') &&
      parsed.privateKeyJwk &&
      typeof parsed.privateKeyJwk === 'object'
    ) {
      return {
        certPem: parsed.certPem,
        privateKeyJwk: parsed.privateKeyJwk,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function saveStoredIdentity(identity: StoredQzIdentity): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(QZ_IDENTITY_STORAGE_KEY, JSON.stringify(identity));
  } catch {
    // ignore storage quota errors
  }
}

async function buildRuntimeIdentity(stored: StoredQzIdentity): Promise<QzIdentity> {
  const subtle = window.crypto.subtle;
  const privateKey = await subtle.importKey(
    'jwk',
    stored.privateKeyJwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-512' },
    false,
    ['sign'],
  );

  return {
    certPem: stored.certPem,
    signBase64: async (toSign: string): Promise<string> => {
      const data = new TextEncoder().encode(toSign);
      const signature = await subtle.sign({ name: 'RSASSA-PKCS1-v1_5' }, privateKey, data);
      return toBase64(new Uint8Array(signature));
    },
  };
}

/**
 * Returns (or creates and persists locally) the device's X.509 certificate and
 * SHA-512/RSA signer for QZ Tray.
 */
export function getOrCreateQzIdentity(): Promise<QzIdentity> {
  if (cachedIdentityPromise) return cachedIdentityPromise;

  cachedIdentityPromise = (async () => {
    const existing = loadStoredIdentity();
    if (existing) {
      try {
        return await buildRuntimeIdentity(existing);
      } catch {
        // Regenerate if stored key is corrupted
      }
    }
    const fresh = await generateSelfSignedQzIdentity();
    saveStoredIdentity(fresh);
    return buildRuntimeIdentity(fresh);
  })().catch(err => {
    cachedIdentityPromise = null;
    throw err;
  });

  return cachedIdentityPromise;
}

/**
 * Downloads the locally generated certificate as `override.crt` so the user
 * can add it to QZ Tray (Site Manager or installation folder) to suppress all
 * "Untrusted website" prompts permanently.
 */
export async function downloadQzOverrideCert(): Promise<void> {
  const identity = await getOrCreateQzIdentity();
  const blob = new Blob([identity.certPem], { type: 'application/x-x509-ca-cert' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'override.crt';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
