import { createInterface } from "node:readline/promises";
import { callModel } from "./model.ts";
import { instructions } from "./instructions.ts";
import { tools } from "./tools/index.ts";
import { load, save } from "./memory/store.ts";

async function agent(event: string) {
  const messages: any[] = [{ role: "user", content: event }];
  for (let step = 0; step < 8; step++) {
    console.log(`\n=== LOOP step ${step + 1} | short memory: ${messages.length} messages ===`);
    const content = await callModel(instructions, tools.map((t) => t.spec), messages);
    messages.push({ role: "assistant", content });
    const calls = content.filter((b: any) => b.type === "tool_use");
    if (!calls.length) return;
    messages.push({ role: "user", content: calls.map((c: any) => {
      console.log(`  -> ${c.name} ${JSON.stringify(c.input)}`);
      const out = tools.find((t) => t.spec.name === c.name)?.run(c.input) ?? "Unknown tool";
      return { type: "tool_result", tool_use_id: c.id, tool_name: c.name, content: JSON.stringify(out) };
    }) });
  }
}

function setShipment(id: string, change: object) {
  const all = load("shipments.json"); // reload so tool changes are kept
  const s = all.find((x: any) => x.customerId === id);
  if (!s) return false;
  Object.assign(s, change);
  save("shipments.json", all);
  return true;
}

const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "\n> " });
console.log("Commands: start | start 1 | remind | paid 1 | 1: message | driver 1: accept | memory | parts | exit");
rl.prompt();
for await (const line of rl) {
  try {
    if (line === "exit") break;
    else if (line === "start" || line.startsWith("start ")) {
      // Staff approval happens in code, before any message goes out.
      const only = line.split(" ")[1];
      const fresh = load("shipments.json").filter((s: any) =>
        s.status === "arrived" && (!only || s.customerId === only));
      console.table(fresh);
      if ((await rl.question("Send arrival messages? (yes/no) ")) === "yes") {
        for (const s of fresh) {
          await agent(`Shipment arrived for customer ${s.customerId}. Tell them; ask pickup or delivery.`);
          setShipment(s.customerId, { status: "notified" });
          const mem = load("memory.json");
          (mem[s.customerId] ??= []).push(`Arrival message sent ${new Date().toLocaleString()}`);
          save("memory.json", mem);
        }
      }
    } else if (line === "remind") {
      const waiting = load("shipments.json").filter((s: any) => s.status === "notified");
      for (const s of waiting) await agent(`Customer ${s.customerId} has not replied. Send one reminder.`);
    } else if (line.startsWith("paid ")) {
      if (setShipment(line.slice(5), { paid: true })) console.log("Payment confirmed by staff.");
    } else if (line.startsWith("driver ")) {
      await agent(`Driver reply for customer shipment (${line}). Record it and inform the customer.`);
    } else if (line === "memory") {
      console.log(load("memory.json"));
    } else if (line === "parts") {
      console.log("MODEL:", process.env.OPENROUTER_API_KEY ? process.env.OPENROUTER_MODEL || "openrouter/free" : process.env.GROQ_API_KEY ? "openai/gpt-oss-20b" : process.env.GEMINI_MODEL || "gemini-4-hydrogen");
      console.log("INSTRUCTIONS:", instructions);
      console.log("TOOLS:", tools.map((t) => t.spec.name).join(", "));
    } else {
      const m = line.match(/^(\d+):\s*(.+)/);
      if (m) await agent(`Message from customer ${m[1]}: ${m[2]}`);
      else console.log("Type the customer number first, e.g. 1: delivery");
    }
  } catch (e: any) { console.log("Error:", e.message); }
  rl.prompt();
}
rl.close();
