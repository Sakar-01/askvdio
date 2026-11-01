import { LayoutGrid, LogOut, Settings as SettingsIcon } from "lucide-react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { Logo, ThemeToggle } from "@/components/common";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/radix";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";

const navClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    "rounded-md px-3 py-1.5 text-sm font-medium transition-colors hover:text-foreground",
    isActive ? "bg-accent text-foreground" : "text-muted-foreground",
  );

export default function AppLayout() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const name = (user?.user_metadata?.full_name as string | undefined) || user?.email || "";
  const avatar = user?.user_metadata?.avatar_url as string | undefined;

  const logout = async () => {
    await supabase.auth.signOut();
    navigate("/");
  };

  return (
    <div className="flex h-screen flex-col">
      <header className="flex h-14 shrink-0 items-center gap-4 border-b px-4">
        <Logo to="/app" />
        <nav className="ml-2 flex items-center gap-1">
          <NavLink to="/app" end className={navClass}>
            Library
          </NavLink>
          <NavLink to="/demo" className={navClass}>
            Demo
          </NavLink>
          <NavLink to="/app/settings" className={navClass}>
            Settings
          </NavLink>
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <ThemeToggle />
          <DropdownMenu>
            <DropdownMenuTrigger
              className="grid h-8 w-8 place-items-center overflow-hidden rounded-full bg-primary/10 text-sm font-semibold text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="Account menu"
            >
              {avatar ? <img src={avatar} alt="" className="h-full w-full object-cover" /> : name.charAt(0).toUpperCase()}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <div className="px-2 py-1.5">
                <p className="truncate text-sm font-medium">{name}</p>
                <p className="truncate text-xs text-muted-foreground">{user?.email}</p>
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => navigate("/app")}>
                <LayoutGrid /> Library
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => navigate("/app/settings")}>
                <SettingsIcon /> Settings
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={logout}>
                <LogOut /> Log out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto">
        <Outlet />
      </main>
    </div>
  );
}
