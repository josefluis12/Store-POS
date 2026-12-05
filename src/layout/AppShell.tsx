import { ReactNode, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { getPosBridge } from '../bridge';
import { api, getUploadsBase } from '../api/client';

export type NavView =
  | 'till'
  | 'session'
  | 'catalog'
  | 'sales'
  | 'reports'
  | 'customers'
  | 'team'
  | 'settings';

type Props = {
  view: NavView;
  onNavigate: (view: NavView) => void;
  title: string;
  stats?: ReactNode;
  children: ReactNode;
  todaySales?: string;
  logo?: string;
};

export default function AppShell({
  view,
  onNavigate,
  title,
  stats,
  children,
  todaySales,
  logo,
}: Props) {
  const { user, logout, hasPerm, apiInfo } = useAuth();
  const logoSrc = logo ? `${getUploadsBase()}/${logo}` : '';
  const tillNumber = apiInfo?.till || 1;
  const [sessionOpenedAt, setSessionOpenedAt] = useState<string | null>(null);
  const [sessionStatus, setSessionStatus] = useState<'loading' | 'open' | 'closed' | 'unavailable'>('loading');

  useEffect(() => {
    let active = true;
    const refreshSession = () => {
      api.getRegisterCurrent(tillNumber).then((result) => {
        if (!active) return;
        setSessionOpenedAt(result.session?.opened_at || null);
        setSessionStatus(result.session ? 'open' : 'closed');
      }).catch(() => {
        if (!active) return;
        setSessionOpenedAt(null);
        setSessionStatus('unavailable');
      });
    };
    refreshSession();
    window.addEventListener('register-session-updated', refreshSession);
    const refreshTimer = window.setInterval(refreshSession, 15000);
    return () => {
      active = false;
      window.removeEventListener('register-session-updated', refreshSession);
      window.clearInterval(refreshTimer);
    };
  }, [tillNumber]);

  const items: { id: NavView; label: string; show: boolean }[] = [
    { id: 'till', label: 'Till', show: true },
    { id: 'catalog', label: 'Catalog', show: hasPerm('perm_products') || hasPerm('perm_categories') },
    { id: 'sales', label: 'Sales', show: hasPerm('perm_transactions') },
    { id: 'reports', label: 'Reports', show: hasPerm('perm_reports') },
    { id: 'customers', label: 'Customers', show: true },
    { id: 'team', label: 'Team', show: hasPerm('perm_users') },
    { id: 'settings', label: 'Settings', show: hasPerm('perm_settings') },
  ];

  return (
    <div className="app">
      <aside className="nav">
        <div className="nav-brand">
          <div className="nav-brand-row">
            {logoSrc ? (
              <img className="nav-logo" src={logoSrc} alt="" />
            ) : (
              <div className="nav-logo nav-logo-fallback" aria-hidden />
            )}
            <div className="nav-brand-text">
              <strong>Store POS</strong>
              <span>{apiInfo?.mode?.replace(' Point of Sale', '') || 'Standalone'}</span>
            </div>
          </div>
        </div>
        {items
          .filter((i) => i.show)
          .map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-btn ${view === item.id ? 'active' : ''}`}
              onClick={() => onNavigate(item.id)}
            >
              {item.label}
            </button>
          ))}
        <div className="nav-spacer" />
        {hasPerm('perm_transactions') && (
          <SessionNavCard
            active={view === 'session'}
            status={sessionStatus}
            openedAt={sessionOpenedAt}
            onClick={() => onNavigate('session')}
          />
        )}
        <button type="button" className="nav-btn" onClick={() => logout()}>
          Sign out
        </button>
        <button type="button" className="nav-btn" onClick={() => getPosBridge().quit()}>
          Quit
        </button>
        <div className="nav-meta">
          <div>{user?.fullname}</div>
          <div>Till #{apiInfo?.till || 1}</div>
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <h1>{title}</h1>
          {stats}
          <div className="spacer" />
          {todaySales != null && (
            <div className="stat-pill">Today {todaySales}</div>
          )}
        </header>
        <main className="main">{children}</main>
      </div>
    </div>
  );
}

function SessionNavCard({
  active,
  status,
  openedAt,
  onClick,
}: {
  active: boolean;
  status: 'loading' | 'open' | 'closed' | 'unavailable';
  openedAt: string | null;
  onClick: () => void;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const statusLabel = status === 'open' ? 'OPEN' : status === 'closed' ? 'CLOSED' : status === 'loading' ? '…' : 'OFFLINE';
  const detail = status === 'open' ? formatElapsed(openedAt, now) : status === 'loading' ? 'Checking shift' : status === 'closed' ? 'No active shift' : 'Status unavailable';

  return (
    <button
      type="button"
      className={`nav-btn nav-session ${active ? 'active' : ''}`}
      onClick={onClick}
      aria-label={`Current session, ${status === 'open' ? `open for ${detail}` : status}`}
    >
      <span className="nav-session-title">
        <span>Current session</span>
        <span className={`nav-session-badge ${status}`}>{statusLabel}</span>
      </span>
      <span className="nav-session-clock"><span aria-hidden="true">◷</span>{detail}</span>
    </button>
  );
}

function formatElapsed(openedAt: string | null, now: number) {
  const openedTime = openedAt ? new Date(openedAt).getTime() : NaN;
  if (!Number.isFinite(openedTime)) return '--:--:--';
  const elapsed = Math.max(0, Math.floor((now - openedTime) / 1000));
  const hours = Math.floor(elapsed / 3600);
  const minutes = Math.floor((elapsed % 3600) / 60);
  const seconds = elapsed % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}
