import { seedFlow } from './demo-data.ts';
console.log('Flow demo records', seedFlow(process.argv.includes('--reset')));
