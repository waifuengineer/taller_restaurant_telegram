// Habla con el cerebro sin Telegram, contra `npm run dev` (necesita DEV_CHAT=1 en .dev.vars).
//
//   npm run chat -- dueña "da de alta el producto taco de asada"   (un mensaje)
//   npm run chat -- dueña "da de alta a Juan"
//   npm run chat -- Juan                                            (modo REPL como el mesero Juan)
import readline from "node:readline/promises";

const URL = process.env.TAQUERIA_URL ?? "http://localhost:8787/dev/chat";
const [as, ...words] = process.argv.slice(2);

if (!as) {
  console.error("Uso: npm run chat -- <dueña | nombre del mesero> [mensaje]");
  process.exit(1);
}

async function send(text) {
  const res = await fetch(URL, { method: "POST", body: JSON.stringify({ as, text }) });
  if (!res.ok) return `(${res.status}) ${await res.text()}`;
  return (await res.json()).reply;
}

if (words.length > 0) {
  console.log(await send(words.join(" ")));
} else {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  for (;;) {
    const text = (await rl.question("> ").catch(() => "salir")).trim();
    if (text === "salir" || text === "exit") break;
    if (text) console.log(await send(text));
  }
  rl.close();
}
