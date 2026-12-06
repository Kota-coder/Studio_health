"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { formatDistanceToNowStrict, parseISO } from 'date-fns';
import { Bell, CheckCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useT } from '@/components/language-provider';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { notifications } from '@/lib/data';
import { cn } from '@/lib/utils';
import type { AppNotification } from '@/types/notification';

const POLL_MS = 60_000;

// The bell in the header: how many notifications are waiting, and the latest ones. Checks for
// new ones every minute while the app is open and visible (one small count query) and says so
// when one arrives. Clicking one marks it read and opens the page it is about.
export function NotificationBell() {
  const t = useT();
  const router = useRouter();
  const { toast } = useToast();
  const { currentUser } = useAuth();
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const [open, setOpen] = useState(false);
  const known = useRef<number | null>(null); // the unread count last seen, to spot new arrivals

  const loadList = useCallback(async () => {
    try { setItems(await notifications.list(30)); } catch { setItems(prev => prev ?? []); }
  }, []);

  const check = useCallback(async () => {
    try {
      const count = await notifications.unreadCount();
      setUnread(count);
      if (known.current !== null && count > known.current) {
        // Something new: say what it is.
        const latest = (await notifications.list(1))[0];
        if (latest && !latest.readAt) toast({ title: latest.title, description: latest.body });
        if (open) loadList();
      }
      known.current = count;
    } catch { /* the bell just keeps its last count */ }
  }, [open, loadList, toast]);

  useEffect(() => {
    if (!currentUser) { setUnread(0); setItems(null); known.current = null; return; }
    check();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') check(); }, POLL_MS);
    const onFocus = () => check();
    window.addEventListener('focus', onFocus);
    return () => { clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, [currentUser, check]);

  if (!currentUser) return null;

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) loadList();
  };

  const openNotification = async (n: AppNotification) => {
    setOpen(false);
    if (!n.readAt) {
      setItems(prev => prev?.map(x => (x.id === n.id ? { ...x, readAt: new Date().toISOString() } : x)) ?? prev);
      setUnread(c => Math.max(0, c - 1));
      known.current = Math.max(0, (known.current ?? 1) - 1);
      notifications.markRead([n.id]).catch(() => undefined);
    }
    if (n.link) router.push(n.link);
  };

  const markAllRead = async () => {
    setItems(prev => prev?.map(x => ({ ...x, readAt: x.readAt ?? new Date().toISOString() })) ?? prev);
    setUnread(0);
    known.current = 0;
    await notifications.markAllRead().catch(() => undefined);
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={unread ? t('Notifications ({n} unread)', { n: unread }) : t('Notifications')}>
          <Bell className="h-5 w-5" />
          {unread > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-none text-destructive-foreground">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(24rem,calc(100vw-1.5rem))] p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <p className="text-sm font-semibold">{t('Notifications')}</p>
          <Button variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={markAllRead} disabled={unread === 0}>
            <CheckCheck className="mr-1 h-3.5 w-3.5" /> {t('Mark all as read')}
          </Button>
        </div>
        <div className="max-h-[70vh] overflow-y-auto">
          {items === null ? (
            <p className="p-4 text-sm text-muted-foreground">{t('Loading…')}</p>
          ) : items.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">{t('Nothing yet. You will be told here when something needs you.')}</p>
          ) : (
            <ul className="divide-y">
              {items.map(n => (
                <li key={n.id}>
                  <button type="button" onClick={() => openNotification(n)}
                    className={cn('flex w-full items-start gap-2 px-3 py-2.5 text-left hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none', !n.readAt && 'bg-primary/5')}>
                    <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-primary')} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className={cn('block break-words text-sm', !n.readAt && 'font-semibold')}>{n.title}</span>
                      {n.body && <span className="block break-words text-xs text-muted-foreground">{n.body}</span>}
                      <span className="block text-xs text-muted-foreground">{formatDistanceToNowStrict(parseISO(n.createdAt), { addSuffix: true })}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
