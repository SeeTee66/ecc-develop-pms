'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { LucideIcon } from 'lucide-react';
import {
  ActivityIcon,
  BarChart3Icon,
  BedDoubleIcon,
  BookUserIcon,
  Building2Icon,
  CalendarDaysIcon,
  CalendarRangeIcon,
  CircleDollarSignIcon,
  ClipboardListIcon,
  DoorClosedIcon,
  FileTextIcon,
  HistoryIcon,
  HouseIcon,
  InboxIcon,
  MailIcon,
  MessageSquareIcon,
  PlugIcon,
  RocketIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TagsIcon,
  TrendingUpIcon,
  UsersIcon,
  UserSquare2Icon,
  WorkflowIcon
} from 'lucide-react';

import { logout } from '@/app/actions';
import { ThemeToggle } from '@/components/theme-toggle';
import { Button } from '@/components/ui/button';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail
} from '@/components/ui/sidebar';

export type NavItem = { href: string; label: string; group: string };

const ICONS: Record<string, LucideIcon> = {
  '/rooms': BedDoubleIcon,
  '/planning': CalendarRangeIcon,
  '/reservations': ClipboardListIcon,
  '/stays': HouseIcon,
  '/housekeeping': SparklesIcon,
  '/cashiering': CircleDollarSignIcon,
  '/close': DoorClosedIcon,
  '/rates': TagsIcon,
  '/restrictions': FileTextIcon,
  '/calendar': CalendarDaysIcon,
  '/guests': UserSquare2Icon,
  '/groups': UsersIcon,
  '/revenue': TrendingUpIcon,
  '/upsells': ActivityIcon,
  '/messages': MessageSquareIcon,
  '/operations': BarChart3Icon,
  '/analytics': BarChart3Icon,
  '/automation': WorkflowIcon,
  '/integrations': PlugIcon,
  '/organization': Building2Icon,
  '/users': BookUserIcon,
  '/emails': MailIcon,
  '/migration': HistoryIcon,
  '/onboarding': RocketIcon,
  '/security': ShieldCheckIcon,
  '/ical': InboxIcon,
  '/google': InboxIcon
};

export function AppSidebar({ items, user }: { items: NavItem[]; user: { name: string; role: string } }) {
  const pathname = usePathname();
  const groups = new Map<string, NavItem[]>();
  for (const item of items) {
    const bucket = groups.get(item.group) ?? [];
    bucket.push(item);
    groups.set(item.group, bucket);
  }

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild size="lg">
              <Link href="/rooms">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sidebar-primary text-xs font-semibold text-sidebar-primary-foreground">
                  R
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-sm font-semibold tracking-tight">RESMART</span>
                  <span className="truncate text-xs text-sidebar-foreground/70">Property management</span>
                </span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        {[...groups.entries()].map(([group, groupItems]) => (
          <SidebarGroup key={group}>
            <SidebarGroupLabel>{group}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {groupItems.map((item) => {
                  const Icon = ICONS[item.href] ?? FileTextIcon;
                  const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                  return (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton asChild tooltip={item.label} isActive={active}>
                        <Link href={item.href}>
                          <Icon aria-hidden="true" />
                          <span>{item.label}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter>
        <div className="flex items-center justify-between gap-2 group-data-[collapsible=icon]:flex-col">
          <div className="min-w-0 px-1 group-data-[collapsible=icon]:hidden">
            <div className="truncate text-sm font-medium">{user.name}</div>
            <div className="truncate text-xs text-muted-foreground">{user.role}</div>
          </div>
          <ThemeToggle />
        </div>
        <form action={logout}>
          <Button type="submit" variant="outline" size="sm" className="w-full">
            Esci
          </Button>
        </form>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
