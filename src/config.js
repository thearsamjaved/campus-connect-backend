import 'dotenv/config';

// Every setting that may live in Azure Key Vault. Vault secret names cannot
// contain underscores, so DB_PASSWORD is stored there as "DB-PASSWORD".
export const VAULT_KEYS = [
  'DB_TYPE', 'DB_URL', 'DB_NAME', 'DB_USER', 'DB_PASSWORD',
  'JWT_SECRET', 'ADMIN_EMAIL', 'ADMIN_PASSWORD',
  'ACTIVITY_STORE', 'COSMOS_ENDPOINT', 'COSMOS_KEY', 'COSMOS_DATABASE', 'COSMOS_CONTAINER', 'UPLOAD_STORAGE',
];

async function vaultClient(url) {
  const { SecretClient } = await import('@azure/keyvault-secrets');
  const { DefaultAzureCredential } = await import('@azure/identity');
  return new SecretClient(url, new DefaultAzureCredential());
}

/** Vault values win over environment values; secrets missing from the vault keep the env value. */
export async function applyKeyVault(env, client) {
  const entries = await Promise.all(VAULT_KEYS.map(async (key) => {
    try {
      return [key, (await client.getSecret(key.replaceAll('_', '-'))).value];
    } catch (err) {
      if (err.statusCode === 404) return null;
      throw err;
    }
  }));
  return { ...env, ...Object.fromEntries(entries.filter(Boolean)) };
}

export function buildConfig(env) {
  const need = (key) => {
    if (!env[key]) throw new Error(`Missing required setting ${key} (see .env.example)`);
    return env[key];
  };
  const oneOf = (key, fallback, allowed) => {
    const value = (env[key] || fallback).toLowerCase();
    if (!allowed.includes(value)) throw new Error(`${key} must be one of: ${allowed.join(', ')}`);
    return value;
  };

  const type = oneOf('DB_TYPE', 'sqlite', ['sqlite', 'mssql']);
  const store = oneOf('ACTIVITY_STORE', 'local', ['local', 'cosmos']);
  if (need('JWT_SECRET').length < 32) throw new Error('JWT_SECRET must be at least 32 characters');

  return {
    port: Number(env.PORT || 4000),
    host: env.HOST || '127.0.0.1',
    timezone: env.CAMPUS_TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone,
    jwtSecret: env.JWT_SECRET,
    admin: { email: need('ADMIN_EMAIL').trim().toLowerCase(), password: need('ADMIN_PASSWORD') },
    db: {
      type,
      url: need('DB_URL'),
      name: need('DB_NAME'),
      user: type === 'mssql' ? need('DB_USER') : undefined,
      password: type === 'mssql' ? need('DB_PASSWORD') : undefined,
      trustServerCertificate: env.DB_TRUST_SERVER_CERTIFICATE === 'true',
    },
    uploads: { connection: env.UPLOAD_STORAGE, account: env.UPLOAD_STORAGE__accountName },
    activity: {
      store,
      file: env.ACTIVITY_FILE || './data/activity.jsonl',
      endpoint: store === 'cosmos' ? need('COSMOS_ENDPOINT') : undefined,
      key: store === 'cosmos' ? need('COSMOS_KEY') : undefined,
      database: env.COSMOS_DATABASE || 'campusconnect',
      container: env.COSMOS_CONTAINER || 'activity',
    },
  };
}

export async function loadConfig(env = process.env) {
  if (!env.KEY_VAULT_URL) return buildConfig(env);
  return buildConfig(await applyKeyVault(env, await vaultClient(env.KEY_VAULT_URL)));
}
