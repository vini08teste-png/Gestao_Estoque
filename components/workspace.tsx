import Link from "next/link";
import { logout } from "@/app/auth-actions";
import { Brand } from "@/components/brand";
import { CompanySelect } from "@/components/company-select";
import { Icon } from "@/components/icon";
import { SidebarToggle } from "@/components/sidebar-toggle";
import { WorkspaceNavLink } from "@/components/workspace-nav-link";
import { WorkspaceMobileMenu, WorkspaceNavGroup } from "@/components/workspace-navigation";
import { canAdminister, type AccessScope } from "@/lib/auth";
import { deliveryHistoryTitle, inventoryTitle, itemCatalogTitle, itemShowcaseTitle, personalEquipmentTitle, personalRequestsTitle, roles } from "@/lib/organization";
import { handlesStock, hasPersonalEquipment } from "@/lib/equipment-access";
import { canViewReports } from "@/lib/reporting";
import { workspaceLocation, workspaceOpenRequests, workspacePendingReceipts } from "@/lib/workspace-context";

export const sections = {
  dashboard: "Visão geral",
  colaboradores: "Colaboradores",
  unidades: "Unidades",
  usuarios: "Acessos e perfis",
  empresa: "Empresa",
  manutencao: "Manutenção",
  epis: itemCatalogTitle,
  estoque: inventoryTitle,
  contratos: "Contratos",
  entregas: deliveryHistoryTitle,
  solicitacoes: "Solicitações",
  "meus-epis": personalEquipmentTitle,
  "minhas-solicitacoes": personalRequestsTitle,
  catalogo: itemShowcaseTitle,
  alertas: "Alertas",
  relatorios: "Relatórios",
  "regras-aprovacao": "Regras de aprovação",
  "itens-esperados": "Itens esperados",
  auditoria: "Auditoria",
};

export type Section = keyof typeof sections;

const sectionIcons: Record<Section, string> = {
  dashboard: "dashboard",
  colaboradores: "groups",
  unidades: "corporate_fare",
  usuarios: "manage_accounts",
  empresa: "domain",
  manutencao: "manage_accounts",
  epis: "category",
  estoque: "inventory_2",
  contratos: "domain",
  entregas: "history",
  solicitacoes: "list_alt",
  "meus-epis": "shield",
  "minhas-solicitacoes": "receipt_long",
  catalogo: "category",
  alertas: "notifications",
  relatorios: "receipt_long",
  "regras-aprovacao": "rule",
  "itens-esperados": "list_alt",
  auditoria: "history",
};

type MenuItem = Section;

export async function Workspace({ scope, companies, section, unitId, contractId, children }: {
  scope: AccessScope;
  companies: { id: string; name: string }[];
  section: Section;
  unitId?: string;
  contractId?: string;
  children: React.ReactNode;
}) {
  const company = scope.companyId === "lynx" ? "lynx" : "tsa";
  const admin = canAdminister(scope);
  const personal = hasPersonalEquipment(scope);
  const employee = scope.role === "EMPLOYEE";
  const stock = handlesStock(scope);
  const reports = canViewReports(scope);
  const base = `/${company}`;
  const groups: { heading: string; items: MenuItem[]; collapsible?: boolean }[] = [
    { heading: "Principal", items: ["dashboard"] },
    { heading: "Minha área", items: personal ? ["meus-epis", ...(employee ? ["minhas-solicitacoes", "catalogo", "colaboradores"] as const : [])] : [] },
    { heading: "Operação", items: employee ? [] : ["solicitacoes", ...(stock ? ["estoque"] as const : []), "entregas", "alertas"] },
    { heading: "Organização", items: employee ? [] : ["colaboradores", "unidades", ...(stock ? ["contratos"] as const : [])] },
    // Auditoria: só o administrador vê.
    { heading: "Controle", items: [...(reports ? ["relatorios"] as const : []), ...(admin ? ["auditoria"] as const : [])] },
    { heading: "Configurações", collapsible: true, items: [
      ...(stock ? ["epis"] as const : []), ...(admin ? ["usuarios", "regras-aprovacao", "itens-esperados", "empresa"] as const : []),
    ] },
  ];
  const label = (item: MenuItem) => {
    if (employee && item === "colaboradores") return "Meu cadastro";
    if (item === "colaboradores" && scope.role === "SUPERVISOR") return "Minha equipe";
    return item === "colaboradores" && scope.role === "MANAGER" ? "Equipe" : sections[item];
  };
  const activeItem = section === "minhas-solicitacoes" && !employee ? "solicitacoes" : section;
  const [location, requests, receipts] = await Promise.all([
    workspaceLocation(scope, unitId, contractId), workspaceOpenRequests(scope, employee), personal ? workspacePendingReceipts(scope) : 0,
  ]);
  const links = groups.filter(({ items }) => items.length).map(({ heading, items, collapsible }) => {
    const active = items.includes(activeItem);
    return <WorkspaceNavGroup key={`${heading}-${active}`} label={heading} collapsible={collapsible} active={active}>
      {items.map((item) => <WorkspaceNavLink key={item} active={activeItem === item}
        href={item === "dashboard" ? base : `${base}/${item}`}
        icon={sectionIcons[item]} label={label(item)}
        pending={item === "meus-epis" ? { count: receipts, label: "a confirmar" } :
          (item === "solicitacoes" || item === "minhas-solicitacoes") ? { count: requests, label: "em aberto" } : undefined} />)}
    </WorkspaceNavGroup>;
  });
  const account = (
    <div className="account">
      <Link href="/conta/senha" className="account-password" title="Trocar senha" aria-label="Trocar senha">
        <Icon name="lock_reset" /><span className="account-action-label">Trocar senha</span>
      </Link>
      <form action={logout}><button className="logout" type="submit" title="Sair" aria-label="Sair">
        <Icon name="logout" /><span className="account-action-label">Sair</span>
      </button></form>
    </div>
  );
  const profile = <div className="account-info"><strong>{scope.name}</strong><small>{roles[scope.role]}</small></div>;
  return (
    <div className="shell" data-company={company} data-employee={employee || undefined}>
      <a className="skip-link" href="#conteudo">Ir para o conteúdo</a>
      <aside className="sidebar" id="epi-sidebar">
        <Link href={base} className="site-brand"><Brand company={company} variant="white" /></Link>
        <nav className="main-nav" aria-label="Menu principal">{links}</nav>
        {account}
      </aside>
      <div className="workspace">
        <header className="topbar">
          <div className="topbar-start">
            <SidebarToggle />
            {!employee && <WorkspaceMobileMenu key={`${company}/${section}`} brand={<Brand company={company} variant="white" />}>
              {profile}
              <nav className="main-nav" aria-label="Navegação móvel">{links}</nav>
              {account}
            </WorkspaceMobileMenu>}
            <div className="topbar-context">
              {admin && companies.length > 1 ? <CompanySelect companyId={company} companies={companies.map(({ id, name }) => ({ id, name }))}
                section={section === "alertas" || section === "relatorios" || section === "auditoria" ? section : undefined} /> :
                <strong className="company-context">{scope.company.name}</strong>}
              {location && <span className="scope-context">{location}</span>}
            </div>
          </div>
          <div className="topbar-end">
            {reports && <Link className="button topbar-alerts" aria-label="Abrir alertas" title="Alertas" href={`${base}/alertas`}>
              <Icon name="notifications" />
            </Link>}
            {profile}
          </div>
        </header>
        <main className="content" id="conteudo" tabIndex={-1}>{children}</main>
        {employee && <div className="employee-navigation" role="navigation" aria-label="Área do colaborador">
          {([["dashboard", "Início", 0, ""], ["meus-epis", personalEquipmentTitle, receipts, "a confirmar"],
            ["minhas-solicitacoes", "Pedidos", requests, "em aberto"], ["catalogo", "Catálogo", 0, ""]] as const).map(([item, title, value, pending]) =>
            <Link key={item} className="employee-nav-link" aria-current={section === item ? "page" : undefined}
              href={item === "dashboard" ? base : `${base}/${item}`}>
              <Icon name={sectionIcons[item]} /><span>{title}</span>
              {value > 0 && <span className="nav-count"><span aria-hidden="true">{value > 99 ? "99+" : value}</span><span className="sr-only">{value} {pending}</span></span>}
            </Link>)}
          <WorkspaceMobileMenu key={`${company}/${section}`} profile current={section === "colaboradores"} brand={<Brand company={company} variant="white" />}>
            {profile}
            <nav className="main-nav" aria-label="Área do perfil">
              <WorkspaceNavLink href={`${base}/colaboradores`} active={section === "colaboradores"} icon="groups" label="Meu cadastro" />
            </nav>
            {account}
          </WorkspaceMobileMenu>
        </div>}
      </div>
    </div>
  );
}
