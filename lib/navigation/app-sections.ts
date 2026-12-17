// lib/navigation/app-sections.ts
import {
  BarChart3,
  FileText,
  Wallet,
  Plug,
  MessageCircle,
  GraduationCap,
  Grid2X2,
  Home,
  Inbox,
  Landmark,
  ChartCandlestick,
  Library,
  Settings,
  UserRound,
  UsersRound,
  ShieldCheck,
  Upload,
} from "lucide-react";

export const APP_SECTIONS = {
  whatsapp: { label: "WhatsApp", href: "/whatsapp", icon: MessageCircle },
  tenders: { label: "Licitaciones", href: "/tenders", icon: Landmark },
  trading: { label: "Trading", href: "/trading", icon: ChartCandlestick },
  dashboard: {
    label: "Inicio",
    href: "/dashboard",
    icon: Home,
  },
  knowledge: {
    label: "Conocimiento",
    href: "/knowledge",
    icon: Library,
  },
  analytics: {
    label: "Analítica",
    href: "/analytics",
    icon: BarChart3,
  },
  personalFinance: {
    label: "Mis finanzas",
    href: "/finanzas",
    icon: Wallet,
  },
  importar: {
    label: "Importar",
    href: "/importar",
    icon: Upload,
  },
  documentacion: {
    label: "Documentación",
    href: "/documentacion",
    icon: FileText,
  },
  connectors: {
    label: "Conectores",
    href: "/connectors",
    icon: Plug,
  },
  courses: {
    label: "Academy",
    href: "/courses",
    icon: GraduationCap,
  },
  achievements: {
    label: "Logros",
    href: "/achievements",
    icon: Grid2X2,
  },
  notifications: {
    label: "Bandeja",
    href: "/notifications",
    icon: Inbox,
  },
  mySpace: {
    label: "Mi espacio",
    href: "/my-space",
    icon: UserRound,
  },
  users: {
    label: "Usuarios",
    href: "/users",
    icon: UsersRound,
  },
  admin: {
    label: "Administración",
    href: "/admin",
    icon: ShieldCheck,
  },
  settings: {
    label: "Configuración",
    href: "/settings",
    icon: Settings,
  },
} as const;

export type AppSectionKey =
  keyof typeof APP_SECTIONS;
