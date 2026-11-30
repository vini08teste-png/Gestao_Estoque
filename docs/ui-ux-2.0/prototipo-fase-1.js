const byId = (id) => document.getElementById(id);

// As posições e seus limites servem apenas à demonstração visual.
const stock = [
  { id: "botina", name: "Botina de segurança", type: "EPI", ca: "49821", quantity: 2 },
  { id: "camisa", name: "Camisa de manga longa", type: "Uniforme", quantity: 18 },
  { id: "capacete", name: "Capacete classe B", type: "EPI", ca: "49216", quantity: 0 },
  { id: "luva", name: "Luva anticorte", type: "EPI", ca: "50743", quantity: 32 },
  { id: "oculos", name: "Óculos de proteção", type: "EPI", ca: "38162", quantity: 4, blocked: true },
  { id: "abafador", name: "Abafador tipo concha", type: "EPI", ca: "41297", quantity: 12 },
  { id: "calca", name: "Calça operacional", type: "Uniforme", quantity: 24 },
  { id: "colete", name: "Colete de sinalização", type: "Uniforme", quantity: 9 },
  { id: "protetor", name: "Protetor auditivo", type: "EPI", ca: "43758", quantity: 38 },
  { id: "respirador", name: "Respirador PFF2", type: "EPI", ca: "38659", quantity: 3 },
];
const companies = {
  tsa: { label: "TSA", logo: "1782910616235-fkyiyymb1v9.png" },
  lynx: { label: "TSA Lynx", logo: "1782911129843-seud1hunsq.png" },
};
const filters = [byId("search"), byId("type"), byId("status")];
const [search, type, status] = filters;
const size = 5;
let page = 1;

function positionStatus(item) {
  if (item.blocked) return { label: "Indisponível", tone: "critical" };
  if (item.quantity === 0) return { label: "Sem estoque", tone: "critical" };
  if (item.quantity <= 5) return { label: "Estoque baixo", tone: "warning" };
  return { label: "Disponível", tone: "success" };
}

function renderStock(focusItem) {
  const counts = stock.map(positionStatus);
  const summary = [
    ["Itens cadastrados", stock.length, ""],
    ["Estoque baixo", counts.filter(({ label }) => label === "Estoque baixo").length, "warning"],
    ["Sem estoque", counts.filter(({ label }) => label === "Sem estoque").length, "critical"],
    ["Indisponíveis", counts.filter(({ label }) => label === "Indisponível").length, "critical"],
  ];
  byId("metrics").innerHTML = summary.map(([label, count, tone]) => `<div><dt>${label}</dt><dd class="${tone}">${count}</dd></div>`).join("");

  const term = search.value.trim().toLocaleLowerCase("pt-BR");
  const filtered = stock.filter((item) =>
    (item.name.toLocaleLowerCase("pt-BR").includes(term) || item.ca?.includes(term)) &&
    (!type.value || item.type === type.value) && (!status.value || positionStatus(item).label === status.value));
  const pages = Math.max(1, Math.ceil(filtered.length / size));
  page = Math.min(page, pages);
  const start = (page - 1) * size;
  const rows = filtered.slice(start, start + size);
  // Somente os dados fixos acima e a quantidade validada são inseridos nas linhas.
  byId("items").innerHTML = rows.map((item) => {
    const { label, tone } = positionStatus(item);
    return `<tr role="row">
      <th scope="row" role="rowheader">${item.name}</th>
      <td class="type-cell" role="cell">${item.type}</td>
      <td class="code" role="cell"><span class="mobile-label" aria-hidden="true">CA </span>${item.ca ?? "—"}</td>
      <td class="numeric" role="cell"><strong>${item.quantity}</strong> un.</td>
      <td class="state-cell" role="cell"><span class="badge ${tone}">${label}</span></td>
      <td class="actions-cell" role="cell"><button class="icon-button" id="actions-${item.id}" type="button" popovertarget="menu-${item.id}" aria-label="Ações de ${item.name}" title="Ações">⋯</button>
        <div class="row-menu" id="menu-${item.id}" popover role="group" aria-label="Ações de ${item.name}">
          <button type="button" data-operation="details" data-item="${item.id}">Consultar detalhes</button>
          <button type="button" data-operation="edit" data-item="${item.id}">Editar quantidade</button>
          <button class="danger" type="button" data-operation="erase" data-item="${item.id}">Excluir saldo</button>
        </div>
      </td></tr>`;
  }).join("");
  byId("empty").hidden = rows.length > 0;
  document.querySelector(".stock-table").hidden = rows.length === 0;
  byId("clear").hidden = !filters.some(({ value }) => value);
  byId("range").textContent = filtered.length <= 1 ? `${filtered.length} ${filtered.length ? "item" : "itens"}` :
    `${start + 1}–${start + rows.length} de ${filtered.length} itens`;
  byId("previous").disabled = page <= 1;
  byId("next").disabled = page >= pages;
  if (focusItem) (byId(`actions-${focusItem.id}`) ?? search).focus();
}

for (const filter of filters) filter.addEventListener("input", () => { page = 1; renderStock(); });
for (const buttonId of ["clear", "empty-clear"]) byId(buttonId).addEventListener("click", () => {
  for (const filter of filters) filter.value = "";
  page = 1;
  renderStock();
  search.focus();
});
for (const [buttonId, direction] of [["previous", -1], ["next", 1]]) byId(buttonId).addEventListener("click", () => {
  page += direction;
  renderStock();
  if (byId(buttonId).disabled) byId(direction === 1 ? "previous" : "next").focus();
});

for (const button of document.querySelectorAll("[data-theme]")) button.addEventListener("click", () => {
  const company = companies[button.dataset.theme];
  document.documentElement.dataset.company = button.dataset.theme;
  byId("logo").src = `../../figures/${company.logo}`;
  byId("logo").alt = company.label;
  for (const option of button.parentElement.querySelectorAll("button")) option.setAttribute("aria-pressed", option === button);
});

function showView() {
  const view = location.hash === "#componentes" ? "componentes" : "estoque";
  byId("stock-message").hidden = true;
  for (const section of [byId("estoque"), byId("componentes")]) section.hidden = section.id !== view;
  for (const link of document.querySelectorAll("[data-view]")) {
    if (link.dataset.view === view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}
window.addEventListener("hashchange", () => {
  showView();
  if (["#estoque", "#componentes"].includes(location.hash)) document.querySelector(`${location.hash} h1`).focus();
});
showView();

const tabs = [...document.querySelectorAll("[role=tab]")];
function selectTab(selected, focus = false) {
  for (const tab of tabs) {
    const active = tab === selected;
    tab.setAttribute("aria-selected", active);
    tab.tabIndex = active ? 0 : -1;
    byId(tab.getAttribute("aria-controls")).hidden = !active;
  }
  if (focus) selected.focus();
}
tabs.forEach((tab, index) => {
  tab.addEventListener("click", () => selectTab(tab));
  tab.addEventListener("keydown", (event) => {
    const next = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    selectTab(tabs[next], true);
  });
});

const sampleName = byId("example-name");
byId("sample-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const valid = Boolean(sampleName.value.trim());
  byId("name-error").hidden = valid;
  byId("sample-success").hidden = !valid;
  sampleName.setAttribute("aria-invalid", !valid);
  if (!valid) sampleName.focus();
});

const dialog = byId("stock-dialog");
const details = byId("details");
const amount = byId("amount");
const entry = byId("entry-item");
const submit = byId("submit-stock");
const amountError = byId("amount-error");
let operation;
let current;
let opener;
let changed = false;

entry.replaceChildren(...stock.map((item) => new Option(item.name, item.id)));

function openOperation(kind, item, target) {
  operation = kind;
  current = item;
  opener = target;
  changed = false;
  if (kind === "details") {
    byId("details-item").textContent = item.name;
    const fields = [["Tipo", item.type], ["Nº do CA", item.ca ?? "—"], ["Saldo", `${item.quantity} un.`], ["Situação", positionStatus(item).label]];
    byId("details-fields").innerHTML = fields.map(([key, value]) => `<div><dt>${key}</dt><dd>${value}</dd></div>`).join("");
    details.showModal();
    return;
  }
  const adding = kind === "entry";
  const erasing = kind === "erase";
  byId("entry-field").hidden = !adding;
  byId("amount-field").hidden = erasing;
  byId("erase-note").hidden = !erasing;
  amountError.hidden = true;
  amount.removeAttribute("aria-invalid");
  byId("dialog-title").textContent = adding ? "Registrar entrada" : erasing ? "Excluir saldo" : "Editar quantidade";
  byId("dialog-item").textContent = adding ? "Unidade Modelo · Contrato CT-024" : item.name;
  byId("amount-label").textContent = adding ? "Quantidade de entrada (obrigatório)" : "Quantidade correta (obrigatório)";
  amount.min = adding ? 1 : 0;
  amount.max = 1000000;
  amount.value = adding ? "" : item.quantity;
  submit.textContent = erasing ? "Excluir saldo" : adding ? "Registrar entrada" : "Salvar quantidade";
  submit.classList.toggle("destructive", erasing);
  submit.classList.toggle("primary", !erasing);
  dialog.showModal();
  if (erasing) dialog.querySelector(".overlay-footer [data-close]").focus();
  else (adding ? entry : amount).focus();
}

byId("new-entry").addEventListener("click", (event) => openOperation("entry", stock[0], event.currentTarget));
byId("items").addEventListener("click", (event) => {
  const action = event.target.closest("[data-operation]");
  if (!action) return;
  const item = stock.find(({ id }) => id === action.dataset.item);
  action.closest("[popover]").hidePopover();
  openOperation(action.dataset.operation, item, byId(`actions-${item.id}`));
});
for (const button of document.querySelectorAll("[data-example]")) button.addEventListener("click", () => {
  openOperation(button.dataset.example, stock[0], button);
});

byId("stock-form").addEventListener("submit", (event) => {
  event.preventDefault();
  amountError.hidden = true;
  const value = amount.valueAsNumber;
  if (operation !== "erase" && (!Number.isInteger(value) || value < Number(amount.min) || value > Number(amount.max))) {
    amountError.textContent = `Informe um número inteiro de ${amount.min} a 1.000.000.`;
    amountError.hidden = false;
    amount.setAttribute("aria-invalid", true);
    amount.focus();
    return;
  }
  if (operation === "entry") {
    current = stock.find(({ id }) => id === entry.value);
    current.quantity += value;
  } else current.quantity = operation === "erase" ? 0 : value;
  changed = true;
  const message = byId("stock-message");
  message.hidden = false;
  message.textContent = operation === "entry" ? "Entrada registrada na demonstração." : "Quantidade atualizada na demonstração.";
  dialog.close();
});

for (const overlay of [dialog, details]) {
  for (const button of overlay.querySelectorAll("[data-close]")) button.addEventListener("click", () => overlay.close());
  overlay.addEventListener("close", () => {
    if (changed) {
      const matchingAction = opener.id === `actions-${current.id}`;
      renderStock(matchingAction ? current : undefined);
      changed = false;
      if (matchingAction) return;
    }
    opener?.focus();
  });
}

renderStock();
