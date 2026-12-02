import Link from "next/link";
import { notFound } from "next/navigation";
import { Brand } from "@/components/brand";
import { requireScope } from "@/lib/auth";
import { db } from "@/lib/db";
import { deliveryWhere } from "@/lib/equipment-access";
import { formatDay } from "@/lib/equipment";
import { isCompany } from "@/lib/organization";
import { receiptHash, receiptTitle, validSeal, type SignedReceipt } from "@/lib/receipt-signature";

const dateTimeInBrazil = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short",
});

/** Conteúdo antigo (demonstração local), gravado diretamente no recebimento. */
type LegacyReceipt = {
  companyId: string; deliveryId: string; actorId: string; confirmedAt: string; method: string; verificationCode: string; consent: string;
  employee: { name: string; registration: string }; term: { version: string; content: string; demo?: boolean };
  items: { id: string; description: string; certificate: string | null; quantity: number; deliveredAt: string }[];
};

export default async function SignedReceiptPage({ params }: { params: Promise<{ companyId: string; deliveryId: string }> }) {
  const { companyId, deliveryId } = await params;
  if (!isCompany(companyId)) notFound();
  const { scope } = await requireScope(companyId);
  const receipt = await db.deliveryReceipt.findFirst({
    where: { companyId, deliveryId, delivery: deliveryWhere(scope) },
    select: { signedContent: true, signatureHash: true, verificationCode: true, actorId: true, confirmedAt: true,
      acceptance: { select: { code: true, signedContent: true, signatureHash: true, seal: true, actorId: true, confirmedAt: true, ipAddress: true, userAgent: true } } },
  });
  if (!receipt) notFound();
  const back = <Link className="button" href={`/${companyId}/${scope.role === "EMPLOYEE" ? "meus-epis" : "entregas"}`}>Voltar</Link>;
  const page = (body: React.ReactNode) => <main className="content receipt-document" data-company={companyId}>
    <header className="page-heading"><div><Brand company={companyId} variant="color" /><h1>Comprovante de aceite</h1></div>{back}</header>
    <section className="panel receipt-document-panel">{body}</section>
  </main>;

  if (receipt.acceptance) {
    const acceptance = receipt.acceptance;
    // Integridade: o hash confere o conteúdo, e o selo HMAC prova que foi gravado pelo servidor.
    const intact = receiptHash(acceptance.signedContent) === acceptance.signatureHash && validSeal(acceptance.signedContent, acceptance.seal);
    const signed = JSON.parse(acceptance.signedContent) as SignedReceipt;
    const consistent = intact && signed.companyId === companyId && signed.code === acceptance.code && signed.actorId === acceptance.actorId &&
      signed.confirmedAt === acceptance.confirmedAt.toISOString() && signed.items.some((item) => item.deliveryId === deliveryId);
    if (!consistent) return page(<p className="feedback error" role="alert">Aceite inválido ou alterado. O conteúdo não confere com o selo registrado.</p>);
    return page(<>
      <p className="feedback success" role="status">Aceite válido · conteúdo original preservado</p>
      <h2>{receiptTitle}</h2>
      <dl className="delivery-summary">
        <div><dt>Colaborador</dt><dd>{signed.employee.name}</dd></div>
        <div><dt>Matrícula</dt><dd>{signed.employee.registration}</dd></div>
        <div><dt>Assinado em</dt><dd>{dateTimeInBrazil.format(acceptance.confirmedAt)}</dd></div>
        <div><dt>Método</dt><dd>{signed.method}</dd></div>
        <div><dt>Versão do termo</dt><dd>{signed.term.version}</dd></div>
        <div><dt>Código de verificação</dt><dd><strong>{acceptance.code}</strong></dd></div>
        <div><dt>IP</dt><dd>{acceptance.ipAddress ?? "Não informado"}</dd></div>
        <div><dt>Navegador</dt><dd>{acceptance.userAgent ?? "Não informado"}</dd></div>
      </dl>
      <h2>Equipamentos confirmados</h2>
      <ul>{signed.items.map((item) => <li key={item.deliveryId}>
        {item.quantity} × {item.description} · CA {item.certificate ?? "—"} · {formatDay(new Date(item.deliveredAt))}
      </li>)}</ul>
      <h2>Termo aceito</h2>
      <p className="receipt-term-text">{signed.term.content}</p>
      <p>{signed.consent}</p>
      <p><small>SHA-256 <code>{acceptance.signatureHash}</code> · selo do servidor verificado</small></p>
    </>);
  }

  if (!receipt.signedContent || !receipt.signatureHash || receiptHash(receipt.signedContent) !== receipt.signatureHash) notFound();
  const signed = JSON.parse(receipt.signedContent) as LegacyReceipt;
  if (signed.companyId !== companyId || signed.deliveryId !== deliveryId || signed.verificationCode !== receipt.verificationCode ||
      signed.actorId !== receipt.actorId || signed.confirmedAt !== receipt.confirmedAt.toISOString()) notFound();
  return page(<>
    {signed.term.demo && <p className="feedback">Termo de demonstração</p>}
    <h2>{receiptTitle}</h2>
    <dl className="delivery-summary">
      <div><dt>Colaborador</dt><dd>{signed.employee.name}</dd></div>
      <div><dt>Matrícula</dt><dd>{signed.employee.registration}</dd></div>
      <div><dt>Assinado em</dt><dd>{dateTimeInBrazil.format(receipt.confirmedAt)}</dd></div>
      <div><dt>Método</dt><dd>{signed.method}</dd></div>
      <div><dt>Versão do termo</dt><dd>{signed.term.version}</dd></div>
      <div><dt>Código de verificação</dt><dd>{signed.verificationCode}</dd></div>
    </dl>
    <h2>Equipamentos confirmados</h2>
    <ul>{signed.items.map((item) => <li key={item.id}>
      {item.quantity} × {item.description} · CA {item.certificate ?? "—"} · {formatDay(new Date(item.deliveredAt))}
    </li>)}</ul>
    <h2>Termo aceito</h2>
    <p className="receipt-term-text">{signed.term.content}</p>
    <p>{signed.consent}</p>
    <p>SHA-256 <code>{receipt.signatureHash}</code></p>
  </>);
}
