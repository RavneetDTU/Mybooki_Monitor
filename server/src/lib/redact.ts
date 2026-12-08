const SECRET_PATTERNS: Array<[RegExp, string]> = [
    [/sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{12,}/g, 'sk-***'],
    [/ek_[A-Za-z0-9_-]{8,}/g, 'ek_***'],
    [/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer ***'],
    [/Basic\s+[A-Za-z0-9+/=]{8,}/gi, 'Basic ***'],
    [/EA[A-Za-z0-9]{30,}/g, 'EA***'],
    [/ya29\.[A-Za-z0-9._-]+/g, 'ya29.***'],
    [/1\/\/[A-Za-z0-9._-]{20,}/g, '1//***'],
    [/AC[a-f0-9]{32}/gi, 'AC***'],
    [/SK[a-f0-9]{32}/gi, 'SK***'],
    [/(access_token|refresh_token|client_secret|api_key|apikey|password|passphrase|signature|token)=([^&\s"']+)/gi, '$1=***'],
    [/("(?:access_token|refresh_token|client_secret|api_key|password|passphrase|private_key|signature|token|value)"\s*:\s*")[^"]*(")/gi, '$1***$2'],
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[private key removed]'],
    [/\+?\d[\d\s-]{9,}\d/g, '[phone removed]'],
    [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email removed]'],
];

const registeredSecrets = new Set<string>();

export function registerSecret(value: string | undefined) {
    if (value && value.length >= 6) registeredSecrets.add(value);
}

export function redact(input: unknown, maxLength = 500): string {
    let text = typeof input === 'string' ? input : input instanceof Error ? input.message : safeStringify(input);
    for (const secret of registeredSecrets) {
        if (text.includes(secret)) text = text.split(secret).join('***');
    }
    for (const [pattern, replacement] of SECRET_PATTERNS) {
        text = text.replace(pattern, replacement);
    }
    if (text.length > maxLength) text = `${text.slice(0, maxLength)}…`;
    return text;
}

export function maskId(value: string | undefined | null, visible = 3): string {
    if (!value) return '';
    if (value.length <= visible * 2) return `${value.slice(0, 1)}***`;
    return `${value.slice(0, visible)}***${value.slice(-visible)}`;
}

function safeStringify(value: unknown) {
    try {
        return JSON.stringify(value) ?? String(value);
    } catch {
        return String(value);
    }
}
