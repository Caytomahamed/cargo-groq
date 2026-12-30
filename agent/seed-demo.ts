import { seedFlow } from './demo-data.ts';
console.log('Demo records', seedFlow(process.argv.includes('--reset')));
