const $ = (selector, root = document) => root.querySelector(selector);

/** Builds an element with text content only, so nothing from the network is ever parsed as HTML. */
function element(tag, text, attributes = {}) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

const shorten = (value) => (value.length > 20 ? `${value.slice(0, 8)}…${value.slice(-8)}` : value);

// ---------------------------------------------------------------- the run

const runButton = $("#run");
const runNote = $("#run-note");
const useRunButton = $("#use-run");
let paymentFromRun = "";

function resetLane(lane) {
  const slip = $(`#lane-${lane}`);
  slip.dataset.state = "idle";
  $(".events", slip).replaceChildren();
  $(".txs", slip).replaceChildren();
  $(".stamp", slip).hidden = true;
  for (const field of slip.querySelectorAll("dd[data-field]")) field.textContent = "–";
}

function printEvent(lane, actor, text) {
  const item = element("li", undefined, { "data-actor": actor });
  const readable = text.replace(/[0-9a-f]{64}/g, shorten);
  item.append(element("span", actor, { class: "actor" }), element("span", readable));
  $(`#lane-${lane} .events`).append(item);
}

function printResult(lane, result) {
  const slip = $(`#lane-${lane}`);
  const paidOnce = result.delivered && result.payments.length === 1;
  slip.dataset.state = paidOnce ? "good" : "bad";
  $('[data-field="delivered"]', slip).textContent = result.delivered ? "1" : "0";
  $('[data-field="payments"]', slip).textContent = String(result.payments.length);
  $(".txs", slip).replaceChildren(
    ...result.payments.map(({ txHash, url }) => {
      const item = element("li");
      item.append(element("a", shorten(txHash), { href: url, target: "_blank", rel: "noreferrer" }));
      return item;
    }),
  );
  const stamp = $(".stamp", slip);
  const count = result.payments.length;
  stamp.textContent = paidOnce ? "PAID ONCE" : count === 2 ? "PAID TWICE" : count > 2 ? `PAID ${count} TIMES` : "NOT DELIVERED";
  stamp.hidden = false;
  if (result.paymentHeader) {
    paymentFromRun = result.paymentHeader;
    useRunButton.disabled = false;
  }
}

function finishRun(note) {
  runButton.disabled = false;
  runButton.textContent = "Run it again";
  runNote.textContent = note;
}

runButton.addEventListener("click", () => {
  resetLane("stock");
  resetLane("once");
  runButton.disabled = true;
  runButton.textContent = "Running on testnet…";
  runNote.textContent = "Funding accounts, paying, and reading the ledger. About a minute.";

  const stream = new EventSource("/api/demo");
  stream.onmessage = (message) => {
    const event = JSON.parse(message.data);
    if (event.done) {
      stream.close();
      finishRun("Done. Every hash above links to the transaction on a public explorer.");
    } else if (event.result) {
      printResult(event.lane, event.result);
    } else if (event.error) {
      printEvent(event.lane, "error", event.error);
    } else {
      printEvent(event.lane, event.actor, event.text);
    }
  };
  stream.onerror = () => {
    stream.close();
    finishRun("The run could not start or was interrupted. Check the server log and try again.");
  };
});

// ---------------------------------------------------------------- the inspector

const VERDICTS = {
  settled: { state: "good", meaning: "The money moved. Do not pay again; present this payment to get the resource." },
  pending: { state: "wait", meaning: "Not settled yet, but the signature is still valid. Do not pay again." },
  unpaid: { state: "bad", meaning: "The signature expired unused. It can never settle, so paying again is safe." },
  unknown: { state: "idle", meaning: "The ledger history no longer covers this payment." },
};

const verdictCard = $("#verdict");
const paymentInput = $("#payment");
let recheck;

function showVerdict(state, word, meaning, rows) {
  verdictCard.dataset.state = state;
  $(".verdict-word", verdictCard).textContent = word;
  $(".verdict-meaning", verdictCard).textContent = meaning;
  $(".rows", verdictCard).replaceChildren(
    ...rows.map(([label, value, href]) => {
      const row = element("div");
      const cell = element("dd");
      cell.append(href ? element("a", value, { href, target: "_blank", rel: "noreferrer" }) : value);
      row.append(element("dt", label), cell);
      return row;
    }),
  );
}

function paymentRows(payment) {
  return [
    ["Payer", payment.payer],
    ["Payee", payment.payee],
    ["Amount", `${payment.amount} units of ${shorten(payment.asset)}`],
    ["Nonce", payment.nonce],
    ["Valid through", `ledger ${payment.expirationLedger}`],
  ];
}

function settlementRows(receipt) {
  return [
    ["Transaction", receipt.txHash, receipt.explorerUrl],
    ["Settled", `ledger ${receipt.ledger}, ${new Date(receipt.closedAt).toLocaleString()}`],
    ["Submitted by", receipt.submitter],
  ];
}

async function readJson(response) {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
  return body;
}

async function check() {
  clearTimeout(recheck);
  const value = paymentInput.value.trim();
  if (!value) return;
  try {
    if (/^[0-9a-f]{64}$/i.test(value)) {
      const receipt = await readJson(await fetch(`/api/receipt/testnet/${value}`));
      showVerdict("good", "settled", VERDICTS.settled.meaning, [...paymentRows(receipt), ...settlementRows(receipt)]);
      return;
    }
    const { authorization, status } = await readJson(
      await fetch("/api/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payment: value }),
      }),
    );
    const verdict = VERDICTS[status.state];
    const rows = paymentRows(authorization);
    if (status.state === "pending") rows.push(["Expires in", `${status.ledgersLeft} ledgers (checking again every 5 s)`]);
    if (status.state === "unknown") rows.push(["Reason", status.reason]);
    if (status.receipt) rows.push(...settlementRows(status.receipt));
    showVerdict(verdict.state, status.state, verdict.meaning, rows);
    if (status.state === "pending") recheck = setTimeout(check, 5000);
  } catch (error) {
    showVerdict("idle", "Could not read that", error.message, []);
  }
}

$("#inspect-form").addEventListener("submit", (event) => {
  event.preventDefault();
  check();
});

useRunButton.addEventListener("click", () => {
  paymentInput.value = paymentFromRun;
  check();
});

$("#unsent").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  showVerdict("idle", "Signing…", "Funding a throwaway account and signing a payment that will never be sent.", []);
  try {
    const { payment } = await readJson(await fetch("/api/unsent", { method: "POST" }));
    paymentInput.value = payment;
    await check();
  } catch (error) {
    showVerdict("idle", "Could not sign", error.message, []);
  }
  button.disabled = false;
});
