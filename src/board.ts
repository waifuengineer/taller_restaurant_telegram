// HTML del tablero del cocinero. El servidor arma los pedacitos y HTMX los acomoda.
import { TIME_ZONE } from "./env";
import { groupItems } from "./services/orders";
import type { Ticket } from "./services/tickets";

export function escape(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function clock(ms: number): string {
  return new Intl.DateTimeFormat("es-MX", { timeZone: TIME_ZONE, hour: "numeric", minute: "2-digit" }).format(ms);
}

export function ticketCard(ticket: Ticket): string {
  const items = groupItems(ticket.items)
    .map((g) => {
      const details = g.details ? ` <em>${escape(g.details)}</em>` : "";
      return `<li><b>${g.count}</b> ${escape(g.name)}${details}</li>`;
    })
    .join("");
  return `<article id="comanda-${ticket.id}" class="card">
  <header><span class="label">${escape(ticket.label)}</span><time>${clock(ticket.created_at)}</time></header>
  <ul>${items}</ul>
  <button class="x" hx-post="/comandas/${ticket.id}/despachar" hx-swap="none" aria-label="Despachar">✕</button>
</article>`;
}

/** Todo el tablero de una vez: al conectar, al reconectar y al deshacer. */
export function fullBoard(tickets: Ticket[]): string {
  return `<div id="tablero" hx-swap-oob="true">${tickets.map(ticketCard).join("")}</div>`;
}

export function appendCard(ticket: Ticket): string {
  return `<div hx-swap-oob="beforeend:#tablero">${ticketCard(ticket)}</div>`;
}

export function replaceCard(ticket: Ticket): string {
  return ticketCard(ticket).replace('class="card"', 'class="card corregida" hx-swap-oob="true"');
}

export function deleteCard(ticketId: number): string {
  return `<div id="comanda-${ticketId}" hx-swap-oob="delete"></div>`;
}

export function undoBar(ticket: Ticket | null): string {
  if (!ticket) return `<div id="deshacer" hx-swap-oob="true"></div>`;
  return `<div id="deshacer" hx-swap-oob="true"><button hx-post="/comandas/${ticket.id}/deshacer" hx-swap="none">↩ Deshacer ${escape(ticket.label)}</button></div>`;
}

/** Lo que ve la tablet ya con sesión: el tablero vacío que se llena por el WebSocket. */
export function boardShell(): string {
  return `<main hx-ext="ws" ws-connect="/ws">
  <div id="sin-conexion" hidden>Sin conexión… reconectando</div>
  <div id="deshacer"></div>
  <div id="tablero"></div>
</main>`;
}

export function loginForm(message = ""): string {
  const error = message ? `<p class="error">${escape(message)}</p>` : "";
  return `<form class="entrar" hx-post="/entrar" hx-target="#app">
  <h1>Cocina</h1>
  <p>Pide el código de hoy escribiéndole <b>/codigo</b> al bot.</p>
  <input name="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required autofocus>
  <button>Entrar</button>
  ${error}
</form>`;
}
