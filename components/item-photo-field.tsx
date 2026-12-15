"use client";

import { useEffect, useId, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { attachmentLimit } from "@/lib/attachment-limits";

const maxSide = 800;
const sourceLimit = 25 * 1024 * 1024;

/** Reduz a imagem no navegador (lado maior de 800 px, JPEG): a foto do celular cabe no envio e no banco. */
async function shrink(file: Blob) {
  if (!file.type.startsWith("image/")) throw new Error("Escolha um arquivo de imagem.");
  if (file.size > sourceLimit) throw new Error("A imagem passa de 25 MB.");
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error("O navegador não conseguiu abrir esta imagem."); });
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("O navegador não conseguiu preparar a imagem.");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob || blob.size > attachmentLimit) throw new Error("A foto não pôde ser preparada. Tente outra imagem.");
  return new File([blob], "foto-do-item.jpg", { type: "image/jpeg" });
}

/** Busca no Google Imagens: o CA entre aspas e o tipo do item; sem CA, o nome e o fabricante. */
function googleQuery(form: HTMLFormElement | null | undefined) {
  const value = (name: string) => {
    const field = form?.elements.namedItem(name);
    return field instanceof HTMLInputElement ? field.value.trim() : "";
  };
  const ca = value("certificate").replace(/\D/g, "");
  const name = value("name");
  if (ca) return `"CA ${Number(ca)}" ${name.split(/[^\p{L}\p{N}]+/u).find(Boolean) ?? ""}`.trim();
  return [name, value("makerModel")].filter(Boolean).join(" ");
}

/**
 * Foto do item no cadastro: tirar no celular, escolher um arquivo ou colar uma imagem copiada do Google Imagens.
 * A foto escolhida vai no campo "itemPhoto"; "removePhoto" pede para apagar a foto atual.
 */
export function ItemPhotoField({ current, itemName }: { current?: string; itemName?: string }) {
  const id = useId();
  const upload = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<File>();
  const [preview, setPreview] = useState("");
  const [remove, setRemove] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const form = upload.current?.form;
    const reset = () => { setPhoto(undefined); setRemove(false); setMessage(""); };
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, []);

  // Depois de salvar, a foto do servidor muda de endereço: a escolha pendente já foi gravada.
  useEffect(() => {
    if (upload.current) upload.current.value = "";
    setPhoto(undefined);
    setRemove(false);
  }, [current]);

  useEffect(() => {
    if (!photo) {
      setPreview("");
      return;
    }
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  /** Coloca a foto (já reduzida) no campo do formulário que vai para o servidor. */
  function attach(file: File | undefined) {
    if (!upload.current) return;
    const transfer = new DataTransfer();
    if (file) transfer.items.add(file);
    upload.current.files = transfer.files;
    setPhoto(file);
    if (file) setRemove(false);
  }

  async function take(file: Blob | undefined) {
    if (!file) return;
    setBusy(true);
    setMessage("Preparando a foto…");
    try {
      attach(await shrink(file));
      setMessage("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Não foi possível abrir a imagem.");
    } finally {
      setBusy(false);
    }
  }

  function pasted(event: ClipboardEvent<HTMLElement>) {
    const file = [...event.clipboardData.files].find((entry) => entry.type.startsWith("image/"));
    event.preventDefault();
    if (file) return void take(file);
    setMessage(/^https?:\/\//i.test(event.clipboardData.getData("text").trim()) ?
      "Isso é o endereço da imagem. No Google, clique com o botão direito na foto e use “Copiar imagem”." :
      "Nenhuma imagem na área de transferência. Copie a foto no Google com “Copiar imagem” e cole aqui.");
  }

  async function pasteButton() {
    if (!navigator.clipboard?.read) {
      setMessage("Este navegador não deixa colar por botão. Clique na área tracejada e use Ctrl+V.");
      return;
    }
    try {
      for (const entry of await navigator.clipboard.read()) {
        const type = entry.types.find((value) => value.startsWith("image/"));
        if (type) return void take(await entry.getType(type));
      }
      setMessage("Nenhuma imagem copiada. No Google, use “Copiar imagem” na foto escolhida.");
    } catch {
      setMessage("O navegador não liberou a área de transferência. Clique na área tracejada e use Ctrl+V.");
    }
  }

  function dropped(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    void take([...event.dataTransfer.files].find((entry) => entry.type.startsWith("image/")));
  }

  const shown = preview || (!remove && current) || "";
  return <fieldset className="item-photo" aria-describedby={`${id}-ajuda`}>
    <legend>Foto do item (opcional)</legend>
    <p id={`${id}-ajuda`} className="item-photo-help">Ajuda a reconhecer o item na entrega e no estoque. A foto é reduzida antes de enviar.</p>
    <input ref={upload} name="itemPhoto" type="file" accept="image/jpeg" hidden tabIndex={-1} aria-hidden="true" />
    <input type="hidden" name="removePhoto" value={remove ? "on" : ""} />
    <div className="item-photo-body">
      <div className="item-photo-preview">
        {shown ? <img src={shown} alt={`Foto de ${itemName || "item"}`} /> : <span>Sem foto</span>}
      </div>
      <div className="item-photo-options">
        <div>
          <strong>Do celular ou do computador</strong>
          <div className="operation-actions">
            <label className="button" aria-disabled={busy}>Tirar foto
              <input type="file" accept="image/*" capture="environment" className="item-photo-input" disabled={busy}
                onChange={(event) => { void take(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />
            </label>
            <label className="button" aria-disabled={busy}>Escolher arquivo
              <input type="file" accept="image/*" className="item-photo-input" disabled={busy} data-testid="item-photo-file"
                onChange={(event) => { void take(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />
            </label>
          </div>
        </div>
        <div>
          <strong>Do Google Imagens</strong>
          <ol className="item-photo-steps">
            <li><button type="button" className="text-action" onClick={(event) => {
              const query = googleQuery(event.currentTarget.form);
              if (!query) return setMessage("Preencha o CA ou o nome do item para buscar a foto.");
              window.open("https://www.google.com/search?" + new URLSearchParams({ tbm: "isch", q: query }), "_blank", "noopener,noreferrer");
            }}>Buscar no Google Imagens</button> (abre em outra aba, já com o CA)</li>
            <li>Na foto certa, clique com o botão direito (no celular, toque e segure) e use &ldquo;Copiar imagem&rdquo;.</li>
            <li>Volte aqui e cole:</li>
          </ol>
          <div className="item-photo-paste" role="textbox" tabIndex={0} aria-label="Colar a imagem copiada" contentEditable suppressContentEditableWarning
            onPaste={pasted} onDrop={dropped} onDragOver={(event) => event.preventDefault()}
            onKeyDown={(event) => { if (!(event.ctrlKey || event.metaKey) && event.key.length === 1) event.preventDefault(); }}
            onInput={(event) => { event.currentTarget.textContent = ""; }} data-placeholder="Clique aqui e use Ctrl+V (ou arraste a imagem)" />
          <button type="button" className="button" disabled={busy} onClick={() => void pasteButton()}>Colar imagem copiada</button>
        </div>
      </div>
    </div>
    {message && <p className="item-photo-message" role={message.startsWith("Preparando") ? "status" : "alert"}>{message}</p>}
    {(photo || (current && !remove)) && <div className="operation-actions">
      {photo && <button type="button" className="text-action" onClick={() => attach(undefined)}>{current ? "Manter a foto atual" : "Descartar esta foto"}</button>}
      {!photo && current && <button type="button" className="text-action danger" onClick={() => setRemove(true)}>Remover foto</button>}
    </div>}
    {remove && !photo && <p className="item-photo-message" role="status">A foto atual será removida ao salvar.
      <button type="button" className="text-action" onClick={() => setRemove(false)}>Desfazer</button></p>}
  </fieldset>;
}
