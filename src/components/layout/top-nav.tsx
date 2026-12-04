"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LogoutButton } from "@/app/(dashboard)/actions";
import {
  List,
  Notebook,
  Brain,
  Question,
  Sparkle,
  X,
  Leaf,
  UserCircle,
} from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { AppAvatar } from "@/components/ui/app-avatar";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NotificationBell } from "@/components/layout/notification-bell";
import { AmbientSound } from "@/components/dashboard/ambient-sound";
import { BlogLink } from "@/components/layout/blog-link";
import { GithubLink } from "@/components/layout/github-link";
import { useOnboarding } from "@/components/onboarding/onboarding-provider";

interface TopNavProps {
  user: {
    id: string;
    name: string;
    email: string;
    image?: string | null;
  };
}

// 主导航：织念的核心页面
const MAIN_NAV = [
  { href: "/notes", label: "笔记库", icon: Notebook },
  { href: "/agent", label: "智能体", icon: Sparkle },
  { href: "/memories", label: "记忆", icon: Brain },
] as const;

export function TopNav({ user }: TopNavProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [avatarId, setAvatarId] = useState(user.image ?? null);
  // 头像更新事件（profile 页换头像后派发）：右上角头像立即同步，不依赖 layout 刷新时机
  useEffect(() => {
    function onAvatarChanged(e: Event) {
      const detail = (e as CustomEvent<string>).detail;
      if (detail) setAvatarId(detail);
    }
    window.addEventListener("avatar:changed", onAvatarChanged);
    return () => window.removeEventListener("avatar:changed", onAvatarChanged);
  }, []);
  const { startTour } = useOnboarding();

  const isActive = (href: string) =>
    pathname === href || (href !== "/notes" && pathname.startsWith(href));

  return (
    <>
      <header className="dashboard-nav pointer-events-none sticky top-0 z-40 w-full text-white">
        <div className="dashboard-nav__inner mx-auto flex h-20 max-w-[1440px] items-center justify-between gap-4 px-4 md:px-8">
          <Link href="/notes" className="pointer-events-auto flex items-center gap-2 rounded-full border border-white/12 bg-[var(--surface-nav-bg)] p-1.5 pr-3 text-xs font-semibold shadow-xl backdrop-blur-2xl lg:hidden"><span className="flex size-7 items-center justify-center rounded-full bg-primary text-primary-foreground"><Leaf className="size-3.5" weight="fill" /></span>织念</Link>
          <div className="atomic-nav pointer-events-auto hidden items-center lg:flex">
            <Link href="/notes" className="atomic-nav__brand flex shrink-0 items-center gap-2.5">
              <span className="flex size-8 items-center justify-center rounded-full bg-primary text-primary-foreground"><Leaf className="size-4" weight="fill" /></span>
              <span className="whitespace-nowrap text-sm font-semibold">织念</span>
            </Link>
            <nav className="atomic-nav__links flex items-center gap-1 justify-around" aria-label="主导航">
              {MAIN_NAV.map((item) => (
                <Link key={item.href} href={item.href} className={cn("rounded-full px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors", isActive(item.href) ? "bg-primary text-primary-foreground" : "text-white/52 hover:bg-white/8 hover:text-white")}>{item.label}</Link>
              ))}
            </nav>
          </div>

          {/* 右侧工具条：头像 + GitHub。
              其余入口收在最右边一个组里，hover / focus 时整组滑开（规则见 globals.css）。
              之所以把它们集中到一组而不是散在原位：宽度过渡要靠 overflow 裁切，
              逐个裁会把环境音面板和博客 tooltip 也裁掉；集中一组才能让裁剪窗口
              在动画结束后统一放开。 */}
          <div className="dashboard-nav__tools pointer-events-auto hidden items-center gap-1 rounded-full border border-white/12 bg-[var(--surface-nav-bg)] p-1.5 shadow-xl backdrop-blur-2xl lg:flex">
            <DropdownMenu>
              <DropdownMenuTrigger aria-label="打开用户菜单" className="flex items-center gap-2 rounded-full bg-white/7 p-1 backdrop-blur-sm transition-all hover:bg-white/12">
                <AppAvatar image={avatarId} name={user.name ?? "U"} size="sm" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56 rounded-xl border border-white/10 bg-background/98 p-1 shadow-2xl backdrop-blur-2xl">
                <div className="flex items-center gap-3 px-3 py-3">
                  <AppAvatar image={avatarId} name={user.name ?? "U"} size="md" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-white truncate">{user.name ?? "用户"}</p>
                    <p className="text-[11px] text-white/35 truncate">{user.email ?? ""}</p>
                  </div>
                </div>
                <div className="h-px bg-white/5 mx-2" />
                <DropdownMenuItem
                  onClick={() => router.push("/profile")}
                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-4 py-2 text-sm text-white/75 transition-colors focus:bg-white/6 hover:bg-white/6 focus:text-white hover:text-white"
                >
                  <UserCircle weight="fill" className="size-4 text-primary" />
                  个人资料
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={startTour}
                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-4 py-2 text-sm text-white/75 transition-colors focus:bg-white/6 hover:bg-white/6 focus:text-white hover:text-white"
                >
                  <Question weight="fill" className="size-4 text-primary" />
                  新手引导
                </DropdownMenuItem>
                <div className="h-px bg-white/5 mx-2" />
                <LogoutButton />
              </DropdownMenuContent>
            </DropdownMenu>
            <GithubLink />
            <div className="nav-tools-extra">
              <BlogLink />
              <AmbientSound />
              <NotificationBell />
            </div>
          </div>

          {/* 移动端：汉堡菜单 */}
          <div className="pointer-events-auto lg:hidden">
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetTrigger className="flex items-center gap-2 rounded-md border border-white/25 bg-white/10 p-1.5 pr-3 text-white">
                <List className="h-4 w-4" />
                <AppAvatar image={avatarId} name={user.name ?? "U"} size="sm" />
              </SheetTrigger>
              <SheetContent side="right" className="w-72 p-0">
                <div className="flex h-16 items-center justify-between border-b border-border px-4">
                  <div className="flex items-center gap-2">
                    <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground font-bold text-xs">
                      织
                    </div>
                    <span className="font-semibold text-sm">菜单</span>
                  </div>
                  <Button variant="ghost" size="icon" onClick={() => setOpen(false)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
                <nav className="grid gap-1 p-3">
                  {MAIN_NAV.map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setOpen(false)}
                      className={cn(
                        "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                        isActive(item.href)
                          ? "bg-accent text-accent-foreground"
                          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                      )}
                    >
                      <item.icon
                        weight={isActive(item.href) ? "fill" : "regular"}
                        className="h-5 w-5"
                      />
                      {item.label}
                    </Link>
                  ))}
                </nav>
                <div className="absolute bottom-4 left-0 right-0 px-4">
                  <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">
                        {user.name ?? "用户"}
                      </p>
                      <p className="text-xs text-muted-foreground truncate">
                        {user.email ?? ""}
                      </p>
                    </div>
                    <Link
                      href="/profile"
                      onClick={() => setOpen(false)}
                      className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
                    >
                      <UserCircle weight="fill" className="size-4" />
                      个人资料
                    </Link>
                    <LogoutButton />
                  </div>
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </header>
    </>
  );
}
