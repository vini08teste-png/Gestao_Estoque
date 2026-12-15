"use client";

import { useEffect, useId, useRef, useState } from "react";
import { attachmentLimit, replacementPhotoTypes } from "@/lib/attachment-limits";

const CameraIcon = () => <svg className="photo-button-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
  <path d="M4 8h3l1.6-2.4A1.5 1.5 0 0 1 9.85 5h4.3a1.5 1.5 0 0 1 1.25.6L17 8h3a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 20 19H4a1.5 1.5 0 0 1-1.5-1.5v-8A1.5 1.5 0 0 1 4 8Z" />
  <circle cx="12" cy="13" r="3.5" />
</svg>;

const GalleryIcon = () => <svg className="photo-button-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
  <rect x="3" y="4.5" width="18" height="15" rx="1.5" />
  <circle cx="8.5" cy="9.5" r="1.5" />
  <path d="m4 18 5-5 3.5 3.5L15 14l5 4.5" />
</svg>;

/**
 * Foto pelo celular ou computador: "Tirar foto" abre a câmera (no celular) e "Enviar foto" abre a galeria ou os arquivos.
 * Um único campo de arquivo; o botão escolhido só liga ou desliga a câmera antes de abrir.
 */
export function ReplacementPhotoField({ name = "replacementPhoto", label = "Foto da justificativa" }: {
  name?: "replacementPhoto" | "retirementPhoto";
  label?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<string>();

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function open(camera: boolean) {
    const field = input.current;
    if (!field) return;
    if (camera) field.setAttribute("capture", "environment");
    else field.removeAttribute("capture");
    field.click();
  }

  return <div className="field photo-capture">
    <label htmlFor={inputId}>{label}</label>
    <input id={inputId} ref={input} name={name} type="file" className="item-photo-input" tabIndex={-1}
      accept={Object.keys(replacementPhotoTypes).join(",")} aria-describedby={`${inputId}-formatos`}
      onChange={(event) => {
        const selected = event.currentTarget.files?.[0];
        const valid = !selected || (selected.size > 0 && selected.size <= attachmentLimit && Object.hasOwn(replacementPhotoTypes, selected.type));
        event.currentTarget.setCustomValidity(valid ? "" : "Selecione uma foto JPG, PNG ou WebP válida de até 3 MB.");
        setPreview(undefined);
        setFile(valid ? selected : undefined);
      }} />
    <div className="photo-capture-actions">
      {/* Só o ícone da câmera; o nome "Tirar foto" fica para leitor de tela e na dica do mouse. */}
      <button type="button" className="button photo-camera-button" aria-label="Tirar foto" title="Tirar foto" onClick={() => open(true)}><CameraIcon /></button>
      <button type="button" className="button" onClick={() => open(false)}><GalleryIcon />Enviar foto</button>
    </div>
    <small id={`${inputId}-formatos`}>JPG, PNG ou WebP de até 3 MB. No celular, o botão da câmera abre a câmera.</small>
    {preview && <div className="replacement-photo">
      <img src={preview} alt="Prévia da foto selecionada" />
      <button type="button" className="text-action" onClick={() => {
        if (!input.current) return;
        input.current.value = "";
        input.current.setCustomValidity("");
        setFile(undefined);
        setPreview(undefined);
      }}>Remover foto</button>
    </div>}
  </div>;
}
