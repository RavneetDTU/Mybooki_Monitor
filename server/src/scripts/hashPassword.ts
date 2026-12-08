import { createInterface } from 'node:readline';
import { hashPassword } from '../lib/auth.js';

async function readPassword() {
    if (process.argv[2]) return process.argv[2];
    const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    const output = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
    const answer = await new Promise<string>((resolve) => {
        rl.question('Admin password: ', resolve);
        output._writeToOutput = () => undefined;
    });
    rl.close();
    process.stderr.write('\n');
    return answer;
}

const password = await readPassword();
if (password.length < 12) {
    process.stderr.write('Use at least 12 characters.\n');
    process.exit(1);
}
process.stdout.write(`${hashPassword(password)}\n`);
