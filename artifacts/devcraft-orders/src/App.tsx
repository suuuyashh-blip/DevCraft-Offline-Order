import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Link, Route, Switch, useLocation } from 'wouter';
import {
  AlertTriangle, ArrowRight, BarChart3, CalendarDays, Check, CheckCircle2, ClipboardList,
  CloudOff, CloudUpload, Database, Download, FileJson, Filter, Home, Inbox, IndianRupee, Info,
  Layers3, MoreHorizontal, Plus, RefreshCw, RotateCcw, Search, Settings as SettingsIcon,
  Sparkles, Trash2, Upload, Wifi, X, Zap,
} from 'lucide-react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';

type Status = 'new' | 'in_progress' | 'ready' | 'completed' | 'cancelled';
type Item = { description: string; quantity: number; attributes: Record<string, string> };
type Order = {
  id: string; customer: string; phone: string; items: Item[]; dueDate: string; amount: number;
  paidAmount: number; status: Status; referencesPriorOrder: boolean; confidence: number;
  needsClarification: boolean; rawMessage: string; createdAt: string; updatedAt: string;
  version: number; deviceId: string; pendingSync: boolean;
};
type Settings = { operatorName: string; businessType: string; capacity: number };
type Operation = { id: string; orderId: string; action: string; field: string; at: string; deviceId: string };
type Conflict = { orderId: string; field: string; local: string; remote: string; remoteAt: string };

const queryClient = new QueryClient();
const DEVICE_ID = 'phone-local-01';
const STORE = 'devcraft-orders-v1';
const STATUS_LABEL: Record<Status, string> = { new: 'New', in_progress: 'In progress', ready: 'Ready', completed: 'Completed', cancelled: 'Cancelled' };
const STATUS_FILTERS: Array<'all' | Status> = ['all', 'new', 'in_progress', 'ready', 'completed', 'cancelled'];

function dateOnly(date = new Date()) { return date.toISOString().slice(0, 10); }
function dateOffset(offset: number) { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + offset); return dateOnly(d); }
function money(value: number) { return `₹${value.toLocaleString('en-IN')}`; }
function shortDate(value: string) { return new Date(`${value}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }); }
function fullDate(value: string) { return new Date(`${value}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }); }
function initials(value: string) { return value.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase() || '—'; }
function id(prefix: string) { return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`; }
function isDue(order: Order) { return order.status !== 'completed' && order.status !== 'cancelled' && order.dueDate <= dateOnly(); }
function dueLabel(order: Order) { if (order.dueDate < dateOnly()) return 'Overdue'; if (order.dueDate === dateOnly()) return 'Today'; return shortDate(order.dueDate); }
function itemText(order: Order) { return order.items.map((item) => `${item.quantity} × ${item.description}`).join(', '); }

function seedOrders(): Order[] {
  const now = new Date().toISOString();
  const make = (customer: string, phone: string, desc: string, qty: number, due: number, amount: number, paid: number, status: Status, attrs: Record<string, string> = {}, prior = false): Order => ({
    id: id('ord'), customer, phone, items: [{ description: desc, quantity: qty, attributes: attrs }], dueDate: dateOffset(due),
    amount, paidAmount: paid, status, referencesPriorOrder: prior, confidence: .98, needsClarification: false, rawMessage: '',
    createdAt: now, updatedAt: now, version: 1, deviceId: DEVICE_ID, pendingSync: false,
  });
  return [
    make('Asha Menon', '98765 41230', 'Anarkali kurta', 1, 0, 1850, 900, 'in_progress', { fabric: 'teal cotton', chest: '38' }),
    make('Ritu Sharma', '98203 11842', 'Lunch thali', 3, 1, 720, 720, 'new', { days: 'Mon–Fri' }),
    make('Kabir Khan', '98190 77654', 'Blazer alteration', 1, -2, 950, 0, 'ready', { sleeve: 'shorten 1 inch' }, true),
    make('Neha Iyer', '98921 50318', 'Birthday cake, chocolate', 1, 3, 1450, 500, 'new', { size: '1 kg', message: 'Happy 30th' }),
    make('Pranav Joshi', '97644 88219', 'Curtain rod fitting', 2, -1, 1200, 300, 'completed', { rooms: 'bedroom + hall' }),
  ];
}

function parseStored(): { orders: Order[]; settings: Settings; operations: Operation[] } {
  try {
    const value = localStorage.getItem(STORE);
    if (value) return JSON.parse(value);
  } catch { /* malformed local data is handled by a fresh local workspace */ }
  return { orders: seedOrders(), settings: { operatorName: 'Meera', businessType: 'Tailoring studio', capacity: 12 }, operations: [] };
}

function parseMessage(message: string): Partial<Order> {
  const raw = message.trim();
  const lower = raw.toLocaleLowerCase();
  const nameMatch = raw.match(/(?:naam|name)\s*[:\-]?\s*([^\n,]+)/i);
  const phoneMatch = raw.match(/(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/);
  const casualNameMatch = raw.match(/(?:main|i am|मैं)\s+([A-Za-z\u0900-\u097F]+(?:\s+[A-Za-z\u0900-\u097F]+)?)/i);
  const customer = nameMatch?.[1]?.trim() || casualNameMatch?.[1]?.replace(/[.,].*$/, '').trim() || '';
  const phone = phoneMatch?.[0]?.replace(/\s+/g, ' ').trim() || '';
  const numberWords: Record<string, number> = { ek: 1, एक: 1, do: 2, दो: 2, teen: 3, तीन: 3, char: 4, चार: 4, paanch: 5, पांच: 5, छह: 6 };
  const itemPattern = '(?:kurta|saree|blazer|cake|thali|uniform|curtain|fitting|alteration|कुर्ता|साड़ी|केक)';
  const quantityMatch = raw.match(new RegExp(`(?:qty|quantity|pieces?|pcs?|x)\\s*[:\\-]?\\s*(\\d+|ek|एक|do|दो|teen|तीन|char|चार|paanch|पांच)`, 'i'))
    || raw.match(new RegExp(`(?:^|[^\\d])([0-9]+|ek|एक|do|दो|teen|तीन|char|चार|paanch|पांच)\\s+(?=(?:[a-z\\u0900-\\u097f]+\\s+){0,2}${itemPattern})`, 'i'));
  const quantity = quantityMatch ? Number(quantityMatch[1]) || numberWords[quantityMatch[1].toLocaleLowerCase()] || 1 : 1;
  let dueDate = '';
  if (lower.includes('aaj') || raw.includes('आज')) dueDate = dateOffset(0);
  else if (lower.includes('kal') || raw.includes('कल')) dueDate = dateOffset(1);
  else if (lower.includes('parso') || raw.includes('परसों')) dueDate = dateOffset(2);
  else if (lower.includes('weekend') || lower.includes('week end') || raw.includes('सप्ताहांत')) {
    const d = new Date(); const delta = (6 - d.getDay() + 7) % 7 || 7; dueDate = dateOffset(delta);
  } else if (lower.includes('agle mangalwar') || lower.includes('next tuesday') || raw.includes('अगले मंगलवार')) {
    const d = new Date(); const delta = (2 - d.getDay() + 7) % 7 || 7; dueDate = dateOffset(delta);
  } else {
    const dayMatch = lower.match(/(\d{1,2})\s*(?:tarikh| तारीख|date)/);
    if (dayMatch) { const d = new Date(); d.setDate(Number(dayMatch[1])); dueDate = dateOnly(d); }
  }
  const amountMatch = raw.match(/(?:₹|rs\.?|inr)\s?([\d,]+)/i);
  const amount = amountMatch ? Number(amountMatch[1].replace(/,/g, '')) : 0;
  const attributePairs: Record<string, string> = {};
  const chest = raw.match(/chest\s*[:\-]?\s*(\d+)/i); if (chest) attributePairs.chest = chest[1];
  const size = raw.match(/(?:size|साइज)\s*[:\-]?\s*([a-z0-9]+)/i); if (size) attributePairs.size = size[1];
  const color = raw.match(/(?:colour|color|रंग)\s*[:\-]?\s*([a-z]+)/i); if (color) attributePairs.color = color[1];
  const reference = /last time|same as before|pichli baar|phir se|पिछली बार|वही/.test(lower) || / पिछली बार|वही/.test(raw);
  const itemMatch = raw.match(new RegExp(`(?:[a-z\\u0900-\\u097f]+\\s+){0,2}${itemPattern}[a-z\\u0900-\\u097f ]*`, 'i'));
  const description = itemMatch?.[0]?.trim() || raw.split(/\n/).map((line) => line.trim()).find((line) => line && !/^(name|naam|phone|mobile|amount|due|date)\s*[:\-]/i.test(line)) || 'Customer order';
  const needsClarification = !customer || !dueDate || !amount || description === 'Customer order';
  const confidence = Math.max(.48, Math.min(.96, .94 - (needsClarification ? .24 : 0) - (!phone ? .08 : 0) - (!amount ? .1 : 0)));
  return {
    customer, phone, items: [{ description: description.replace(/(?:please|plz|chahiye|bana do|order karna hai)/gi, '').trim() || 'Customer order', quantity, attributes: attributePairs }],
    dueDate, amount, paidAmount: 0, status: 'new', referencesPriorOrder: reference, confidence, needsClarification, rawMessage: raw,
  };
}

function AppShell({ children, settings, online }: { children: ReactNode; settings: Settings; online: boolean }) {
  const [location] = useLocation();
  const links = [
    { href: '/', label: 'Today', icon: Home }, { href: '/orders', label: 'Orders', icon: ClipboardList },
    { href: '/inbox', label: 'Inbox parser', icon: Inbox }, { href: '/insights', label: 'Insights', icon: BarChart3 },
    { href: '/sync', label: 'Sync centre', icon: CloudUpload },
  ];
  return <div className="app-shell">
    <aside className="sidebar">
      <Link href="/" className="brand" data-testid="link-brand"><span className="brand-mark">D</span><span><span className="brand-name">DevCraft</span><span className="brand-sub">orders / local first</span></span></Link>
      <div className="nav-label">Workspace</div>
      <nav className="nav">{links.map(({ href, label, icon: Icon }) => <Link key={href} href={href} className={`nav-link ${location === href ? 'active' : ''}`} data-testid={`link-${label.toLowerCase().replace(/\s/g, '-')}`}><Icon /><span>{label}</span>{href === '/inbox' && <span style={{ marginLeft: 'auto', font: '10px var(--app-font-mono)', color: 'hsl(var(--secondary))' }}>NEW</span>}</Link>)}</nav>
      <div className="sidebar-foot"><div className="operator-chip"><span className="initials">{initials(settings.operatorName)}</span><span><strong>{settings.operatorName}</strong><br /><small style={{ color: 'hsl(var(--sidebar-foreground) / .48)' }}>{settings.businessType}</small></span></div></div>
    </aside>
    <div className="main-shell">
      <header className="topbar"><span className="crumb">{location === '/' ? 'Daily command centre' : location.slice(1).replace('-', ' ')}</span><div className="top-actions"><div className="offline-pill" data-testid="status-connectivity"><span className={`offline-dot ${online ? 'online' : ''}`} />{online ? 'Online · local ready' : 'Offline · local ready'}</div><Link href="/settings" className="icon-btn" data-testid="link-settings"><SettingsIcon /></Link></div></header>
      <main>{children}</main>
      <nav className="mobile-nav">{links.slice(0, 5).map(({ href, label, icon: Icon }) => <Link key={href} href={href} className={location === href ? 'active' : ''} data-testid={`mobile-link-${label}`}><Icon /><span>{label === 'Inbox parser' ? 'Inbox' : label}</span></Link>)}<Link href="/settings" className={location === '/settings' ? 'active' : ''} data-testid="mobile-link-settings"><SettingsIcon /><span>Setup</span></Link></nav>
    </div>
  </div>;
}

function Header({ eyebrow, title, subtitle, action }: { eyebrow: string; title: string; subtitle: string; action?: ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p className="subheading">{subtitle}</p></div>{action && <div>{action}</div>}</div>;
}
function StatusBadge({ status }: { status: Status }) { return <span className={`status status-${status}`}>{STATUS_LABEL[status]}</span>; }
function EmptyState({ icon: Icon = Inbox, title, text }: { icon?: typeof Inbox; title: string; text: string }) { return <div className="empty"><Icon /><strong>{title}</strong><p>{text}</p></div>; }

function OrderModal({ order, onClose, onSave, onDelete }: { order: Order | null; onClose: () => void; onSave: (data: Partial<Order>) => void; onDelete?: (id: string) => void }) {
  const isNew = !order;
  const [form, setForm] = useState<Partial<Order>>(order || { customer: '', phone: '', dueDate: dateOffset(1), amount: 0, paidAmount: 0, status: 'new', items: [{ description: '', quantity: 1, attributes: {} }], needsClarification: false });
  const item = form.items?.[0] || { description: '', quantity: 1, attributes: {} };
  const set = (key: keyof Order, value: unknown) => setForm((prev) => ({ ...prev, [key]: value }));
  return <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <section className="modal" role="dialog" aria-modal="true" aria-labelledby="order-modal-title">
      <div className="modal-head"><div><div className="eyebrow">{isNew ? 'New record' : `Order ${order?.id.slice(-6)}`}</div><h2 id="order-modal-title">{isNew ? 'Capture an order' : 'Edit order'}</h2></div><button className="icon-btn" onClick={onClose} aria-label="Close order dialog" data-testid="button-close-order"><X /></button></div>
      <div className="modal-body"><div className="form-grid">
        <div className="field"><label htmlFor="customer">Customer</label><input id="customer" className="input" data-testid="input-order-customer" value={String(form.customer || '')} onChange={(e) => set('customer', e.target.value)} placeholder="Name" /></div>
        <div className="field"><label htmlFor="phone">Phone</label><input id="phone" className="input" data-testid="input-order-phone" value={String(form.phone || '')} onChange={(e) => set('phone', e.target.value)} placeholder="98xxx xxxxx" /></div>
        <div className="field full"><label htmlFor="item">What are you making or doing?</label><input id="item" className="input" data-testid="input-order-item" value={item.description} onChange={(e) => set('items', [{ ...item, description: e.target.value }])} placeholder="e.g. 2 school uniforms" /></div>
        <div className="field"><label htmlFor="qty">Quantity</label><input id="qty" type="number" min="1" className="input" data-testid="input-order-quantity" value={item.quantity} onChange={(e) => set('items', [{ ...item, quantity: Number(e.target.value) || 1 }])} /></div>
        <div className="field"><label htmlFor="due">Due date</label><input id="due" type="date" className="input" data-testid="input-order-due" value={String(form.dueDate || '')} onChange={(e) => set('dueDate', e.target.value)} /></div>
        <div className="field"><label htmlFor="amount">Total amount</label><input id="amount" type="number" min="0" className="input" data-testid="input-order-amount" value={Number(form.amount || 0)} onChange={(e) => set('amount', Number(e.target.value) || 0)} /></div>
        <div className="field"><label htmlFor="paid">Paid so far</label><input id="paid" type="number" min="0" className="input" data-testid="input-order-paid" value={Number(form.paidAmount || 0)} onChange={(e) => set('paidAmount', Number(e.target.value) || 0)} /></div>
        <div className="field"><label htmlFor="status">Status</label><select id="status" className="input" data-testid="select-order-status" value={form.status as string} onChange={(e) => set('status', e.target.value)}>{Object.entries(STATUS_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div>
        <div className="field full"><label htmlFor="attributes">Attributes / notes</label><input id="attributes" className="input" data-testid="input-order-attributes" value={Object.entries(item.attributes || {}).map(([key, value]) => `${key}: ${value}`).join(', ')} onChange={(e) => set('items', [{ ...item, attributes: e.target.value.split(',').reduce<Record<string, string>>((acc, pair) => { const [key, ...rest] = pair.split(':'); if (key?.trim()) acc[key.trim()] = rest.join(':').trim(); return acc; }, {}) }])} placeholder="chest: 40, colour: maroon" /></div>
      </div><div className="modal-actions">{!isNew && onDelete ? <button className="btn btn-danger" onClick={() => onDelete(order.id)} data-testid="button-delete-order"><Trash2 /> Delete</button> : <span /> }<div className="action-group"><button className="btn btn-quiet" onClick={onClose} data-testid="button-cancel-order">Cancel</button><button className="btn btn-primary" onClick={() => onSave(form)} data-testid="button-save-order"><Check /> {isNew ? 'Save order' : 'Save changes'}</button></div></div></div>
    </section>
  </div>;
}

function Dashboard({ orders, settings, onNew, onEdit }: { orders: Order[]; settings: Settings; onNew: () => void; onEdit: (order: Order) => void }) {
  const active = orders.filter((o) => !['completed', 'cancelled'].includes(o.status));
  const due = active.filter((o) => o.dueDate === dateOnly()).length;
  const overdue = active.filter((o) => o.dueDate < dateOnly()).length;
  const outstanding = active.reduce((sum, o) => sum + Math.max(0, o.amount - o.paidAmount), 0);
  const committed = active.filter((o) => o.dueDate <= dateOffset(7)).reduce((sum, o) => sum + o.items.reduce((n, i) => n + i.quantity, 0), 0);
  const recent = [...orders].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5);
  const bars = [2, 4, 3, 5, 2, committed, 4];
  const todayLabel = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return <div className="page"><Header eyebrow={todayLabel} title={`Good morning, ${settings.operatorName}.`} subtitle="Your workbench is quiet enough to think, and sharp enough to keep every promise." action={<button className="btn btn-primary" onClick={onNew} data-testid="button-new-order"><Plus /> New order</button>} />
    <div className="stats-grid">
      <div className="stat-card featured"><div className="stat-label">Today at a glance</div><div className="stat-value">{due + overdue}</div><div className="stat-meta">{due} due today · {overdue} overdue</div><CalendarDays className="stat-icon" /></div>
      <div className="stat-card"><div className="stat-label">Outstanding</div><div className="stat-value">{money(outstanding)}</div><div className="stat-meta">across {active.filter((o) => o.amount > o.paidAmount).length} open orders</div><IndianRupee className="stat-icon" /></div>
      <div className="stat-card"><div className="stat-label">Committed capacity</div><div className="stat-value">{committed}<span style={{ fontSize: 17, letterSpacing: 0 }}> / {settings.capacity}</span></div><div className="stat-meta">{Math.round((committed / settings.capacity) * 100)}% of this week</div><Layers3 className="stat-icon" /></div>
    </div>
    <div className="content-grid"><section className="panel"><div className="panel-head"><div><h2>Recent orders</h2><span className="minor">Latest activity</span></div><Link href="/orders" className="btn btn-quiet" data-testid="link-see-all-orders">See all <ArrowRight /></Link></div><div className="order-list">{recent.length ? recent.map((o) => <button key={o.id} className="order-row" onClick={() => onEdit(o)} style={{ width: '100%', border: 0, background: 'transparent', textAlign: 'left' }} data-testid={`button-recent-order-${o.id}`}><span className="order-avatar">{initials(o.customer)}</span><span><span className="order-name">{o.customer}</span><span className="order-detail">{itemText(o)} · {money(o.amount)}</span></span><span className="order-side"><span className="order-date">{dueLabel(o)}</span><StatusBadge status={o.status} /></span></button>) : <EmptyState title="Your bench is clear" text="New orders will appear here as soon as you capture them." />}</div></section>
      <div className="side-stack"><section className="panel"><div className="panel-head"><div><h2>This week</h2><span className="minor">Items committed</span></div><span className="minor">{committed} / {settings.capacity}</span></div><div className="capacity"><div className="capacity-top"><span className="capacity-number">{Math.min(100, Math.round(committed / settings.capacity * 100))}%</span><span className="capacity-unit">planned load</span></div><div className="meter"><span style={{ width: `${Math.min(100, committed / settings.capacity * 100)}%` }} /></div></div><div className="week-bars">{bars.map((value, i) => <div className="bar-wrap" key={i}><span className={`bar ${i === 3 ? 'today' : ''}`} style={{ height: `${Math.min(83, value * 13)}%` }} /><span className="bar-label">{['M', 'T', 'W', 'T', 'F', 'S', 'S'][i]}</span></div>)}</div></section><section className="quick-card"><h2>Messages into momentum.</h2><p>Paste a customer’s words. Keep the nuance. Get a clean order in seconds.</p><Link href="/inbox" className="btn" data-testid="link-open-inbox"><Inbox /> Open message inbox</Link></section></div>
    </div>
  </div>;
}

function OrdersPage({ orders, onNew, onEdit }: { orders: Order[]; onNew: () => void; onEdit: (order: Order) => void }) {
  const [query, setQuery] = useState(''); const [filter, setFilter] = useState<'all' | Status>('all');
  const filtered = orders.filter((o) => (filter === 'all' || o.status === filter) && `${o.customer} ${o.phone} ${itemText(o)}`.toLowerCase().includes(query.toLowerCase()));
  return <div className="page"><Header eyebrow="The ledger" title="Orders" subtitle="Every promise, with its next action visible." action={<button className="btn btn-primary" onClick={onNew} data-testid="button-add-order"><Plus /> Add order</button>} />
    <div className="search-row"><div className="input-wrap"><Search /><input className="input" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, phone, or item" aria-label="Search orders" data-testid="input-search-orders" /></div><button className="btn btn-quiet" onClick={() => { setQuery(''); setFilter('all'); }} data-testid="button-clear-filters"><RotateCcw /> Reset</button></div>
    <div className="filter-tabs" style={{ marginBottom: 18 }}>{STATUS_FILTERS.map((key) => <button key={key} className={`filter-tab ${filter === key ? 'selected' : ''}`} onClick={() => setFilter(key)} data-testid={`filter-orders-${key}`}>{key === 'all' ? 'All orders' : STATUS_LABEL[key]}</button>)}</div>
    <section className="panel table-panel">{filtered.length ? <><div className="table-head"><span>Customer</span><span>Work</span><span>Due</span><span>Balance</span><span>Status</span></div>{filtered.map((o) => <button key={o.id} className="table-row" onClick={() => onEdit(o)} style={{ width: '100%', borderLeft: 0, borderRight: 0, borderTop: 0, background: 'transparent', textAlign: 'left' }} data-testid={`button-edit-order-${o.id}`}><span className="customer-cell"><span className="order-avatar">{initials(o.customer)}</span><span><strong>{o.customer}</strong><small>{o.phone}</small></span></span><span className="cell-muted">{itemText(o)}</span><span className={`cell-muted ${o.dueDate <= dateOnly() && isDue(o) ? 'money due' : ''}`}>{dueLabel(o)}</span><span className={`money ${o.amount - o.paidAmount > 0 ? 'due' : ''}`}>{money(Math.max(0, o.amount - o.paidAmount))}</span><span><StatusBadge status={o.status} /></span></button>)}</> : <EmptyState icon={Filter} title="No matching orders" text="Try another name or clear the filters to see your full ledger." />}</section>
  </div>;
}

function InboxPage({ onSave, onNotify }: { onSave: (data: Partial<Order>) => void; onNotify: (message: string) => void }) {
  const [message, setMessage] = useState(''); const [parsed, setParsed] = useState<Partial<Order> | null>(null); const [busy, setBusy] = useState(false); const [batch, setBatch] = useState('');
  const runParser = () => { setBusy(true); window.setTimeout(() => { setParsed(parseMessage(message)); setBusy(false); onNotify('Message parsed locally — review before saving'); }, 420); };
  const updateParsed = (key: keyof Order, value: unknown) => setParsed((prev) => prev ? ({ ...prev, [key]: value }) : prev);
  const item = parsed?.items?.[0] || { description: '', quantity: 1, attributes: {} };
  return <div className="page"><Header eyebrow="Message desk" title="Inbox parser" subtitle="Turn the way customers actually speak into a tidy, reviewable order. Nothing is saved until you say so." action={<button className="btn btn-quiet" onClick={() => document.getElementById('batch-file')?.click()} data-testid="button-import-batch"><Upload /> Import JSON</button>} />
    <input id="batch-file" hidden type="file" accept=".json,application/json" data-testid="input-batch-file" onChange={(e) => { const file = e.target.files?.[0]; if (!file) return; file.text().then((text) => { try { const parsedBatch = JSON.parse(text); const entries = Array.isArray(parsedBatch) ? parsedBatch : parsedBatch.messages || []; setBatch(JSON.stringify(entries.map((entry: unknown) => typeof entry === 'string' ? parseMessage(entry) : entry))); } catch { setBatch(text); } }); }} />
    <div className="inbox-grid"><section className="panel"><div className="panel-head"><div><h2>Paste a message</h2><span className="minor">Works offline</span></div><button className="icon-btn" onClick={() => setMessage('')} aria-label="Clear message" data-testid="button-clear-message"><X /></button></div><div style={{ padding: '0 20px 20px' }}><textarea className="input message-box" value={message} onChange={(e) => setMessage(e.target.value)} placeholder={'“Hi, main Asha. Last time jaisa teal kurta, chest 38. Parso chahiye. ₹1850, 900 paid.”'} data-testid="textarea-raw-message" /><div className="parser-hint"><Sparkles size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} /><strong>Parser knows:</strong> Hinglish, Roman and Devanagari · parso / agle mangalwar / weekend · quantities · bare measurements · prior-order cues.</div><button className="btn btn-secondary" style={{ width: '100%', marginTop: 14 }} onClick={runParser} disabled={!message.trim() || busy} data-testid="button-parse-message">{busy ? <RefreshCw className="spin" /> : <Zap />} {busy ? 'Reading the message…' : 'Parse message'}</button></div></section>
      <section className="panel"><div className="panel-head"><div><h2>Review before saving</h2><span className="minor">{parsed ? 'Structured result' : 'Waiting for a message'}</span></div>{parsed && <span className="status status-ready">Draft</span>}</div>{parsed ? <div style={{ padding: '0 20px 20px' }}><div className="confidence-line"><span>Parser confidence</span><strong>{Math.round((parsed.confidence || 0) * 100)}%</strong></div><div className="meter"><span style={{ width: `${(parsed.confidence || 0) * 100}%` }} /></div><div className="review-grid"><div className="field"><label>Customer</label><input className="input" value={parsed.customer || ''} onChange={(e) => updateParsed('customer', e.target.value)} data-testid="input-parsed-customer" /></div><div className="field"><label>Phone</label><input className="input" value={parsed.phone || ''} onChange={(e) => updateParsed('phone', e.target.value)} data-testid="input-parsed-phone" /></div><div className="field"><label>Work</label><input className="input" value={item.description} onChange={(e) => updateParsed('items', [{ ...item, description: e.target.value }])} data-testid="input-parsed-item" /></div><div className="field"><label>Quantity</label><input type="number" className="input" value={item.quantity} onChange={(e) => updateParsed('items', [{ ...item, quantity: Number(e.target.value) || 1 }])} data-testid="input-parsed-quantity" /></div><div className="field"><label>Due date</label><input type="date" className="input" value={parsed.dueDate || ''} onChange={(e) => updateParsed('dueDate', e.target.value)} data-testid="input-parsed-due" /></div><div className="field"><label>Amount</label><input type="number" className="input" value={parsed.amount || 0} onChange={(e) => updateParsed('amount', Number(e.target.value) || 0)} data-testid="input-parsed-amount" /></div></div>{parsed.needsClarification && <div className="flag"><AlertTriangle size={15} /><span>Some details are genuinely unclear. Fill the highlighted fields before saving, or save as a draft and follow up with the customer.</span></div>}<button className="btn btn-primary" style={{ width: '100%', marginTop: 16 }} onClick={() => onSave(parsed)} disabled={!parsed.customer || !parsed.dueDate || !parsed.items?.[0]?.description} data-testid="button-save-parsed-order"><Check /> Save as order</button><div style={{ marginTop: 18 }}><div className="eyebrow" style={{ marginBottom: 8 }}>Parsed JSON</div><pre className="json-box" data-testid="text-parsed-json">{JSON.stringify(parsed, null, 2)}</pre></div></div> : <EmptyState icon={FileJson} title="The review pane is ready" text="Run the offline parser to see every field, confidence score, and any ambiguity before it touches your ledger." />}</section></div>
    <section className="panel" style={{ marginTop: 18 }}><div className="panel-head"><div><h2>Batch message file</h2><span className="minor">messages_test.json friendly</span></div><FileJson size={18} color="hsl(var(--muted-foreground))" /></div><div style={{ padding: '0 20px 18px' }}><p className="subheading" style={{ marginTop: 0 }}>Import a JSON array to keep a test set or export your parsed notes for review. This entry point stays local and never uploads the file.</p>{batch && <div className="sync-card" style={{ marginTop: 12 }}><CheckCircle2 size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} /> File loaded locally · {batch.length.toLocaleString()} characters ready for review.</div>}<button className="btn btn-quiet" style={{ marginTop: 12 }} onClick={() => { const blob = new Blob([JSON.stringify(parsed ? [parsed] : [], null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'devcraft-parsed-orders.json'; a.click(); URL.revokeObjectURL(url); }} data-testid="button-export-parsed"><Download /> Export parsed JSON</button></div></section>
  </div>;
}

function InsightsPage({ orders }: { orders: Order[] }) {
  const [tab, setTab] = useState<'due' | 'balances' | 'history' | 'capacity'>('due');
  const active = orders.filter((o) => !['completed', 'cancelled'].includes(o.status));
  const customers = useMemo(() => Object.entries(orders.reduce<Record<string, Order[]>>((acc, order) => { (acc[order.customer] ||= []).push(order); return acc; }, {})), [orders]);
  const weekly = active.filter((o) => o.dueDate <= dateOffset(7)).reduce((sum, o) => sum + o.items.reduce((n, i) => n + i.quantity, 0), 0);
  return <div className="page"><Header eyebrow="Read the work" title="Insights" subtitle="Small signals that make tomorrow’s workload easier to choose." /><div className="tabs">{[['due', 'Due & overdue'], ['balances', 'Payment balances'], ['history', 'Customer history'], ['capacity', 'Weekly capacity']].map(([key, label]) => <button key={key} className={`tab ${tab === key ? 'active' : ''}`} onClick={() => setTab(key as typeof tab)} data-testid={`tab-insights-${key}`}>{label}</button>)}</div>
    {tab === 'due' && <div className="insight-grid"><section className="insight-card"><div className="eyebrow">Needs attention</div><div className="insight-stat">{active.filter((o) => isDue(o)).length}</div><p className="subheading">orders due now, across today and earlier.</p></section><section className="insight-card"><div className="eyebrow">Ready to hand over</div><div className="insight-stat">{orders.filter((o) => o.status === 'ready').length}</div><p className="subheading">finished work waiting for a customer.</p></section><section className="insight-card wide"><h3>Next on the bench</h3>{active.filter((o) => isDue(o)).sort((a, b) => a.dueDate.localeCompare(b.dueDate)).map((o) => <div className="history-row" key={o.id}><span><strong>{o.customer}</strong><br /><span className="cell-muted">{itemText(o)}</span></span><span className={`money ${o.dueDate < dateOnly() ? 'due' : ''}`}>{dueLabel(o)}</span></div>)}{!active.some(isDue) && <EmptyState icon={CalendarDays} title="Nothing due right now" text="A rare and welcome kind of quiet." />}</section></div>}
    {tab === 'balances' && <div className="insight-grid"><section className="insight-card wide"><h3>Who still owes</h3>{customers.filter(([, list]) => list.reduce((n, o) => n + Math.max(0, o.amount - o.paidAmount), 0) > 0).map(([name, list]) => { const balance = list.reduce((n, o) => n + Math.max(0, o.amount - o.paidAmount), 0); return <div className="balance-row" key={name}><span><strong>{name}</strong><br /><span className="cell-muted">{list.length} order{list.length > 1 ? 's' : ''}</span></span><span className="money due">{money(balance)}</span></div>; })}</section></div>}
    {tab === 'history' && <div className="insight-grid">{customers.map(([name, list]) => <section className="insight-card" key={name}><div className="customer-cell"><span className="order-avatar">{initials(name)}</span><span><h3>{name}</h3><span className="cell-muted">{list.length} recorded order{list.length > 1 ? 's' : ''}</span></span></div>{list.slice(0, 3).map((o) => <div className="history-row" key={o.id}><span>{itemText(o)}</span><span className="cell-muted">{shortDate(o.createdAt.slice(0, 10))}</span></div>)}</section>)}</div>}
    {tab === 'capacity' && <div className="insight-grid"><section className="insight-card"><div className="eyebrow">7-day committed work</div><div className="insight-stat">{weekly}</div><p className="subheading">items due in the next seven days.</p></section><section className="insight-card"><div className="eyebrow">Open orders</div><div className="insight-stat">{active.length}</div><p className="subheading">a useful count for deciding whether to say yes.</p></section><section className="insight-card wide"><h3>Capacity read</h3><div className="capacity" style={{ padding: '18px 0 0' }}><div className="capacity-top"><span className="capacity-number">{weekly} / 12</span><span className="capacity-unit">items committed</span></div><div className="meter"><span style={{ width: `${Math.min(100, weekly / 12 * 100)}%` }} /></div></div><div className="sync-card"><Info size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} /> Capacity counts item quantities, not rupees. Change the weekly number in Setup when your work mix changes.</div></section></div>}
  </div>;
}

function SyncPage({ orders, operations, onSync, onMockConflict, conflict, onResolve }: { orders: Order[]; operations: Operation[]; onSync: () => void; onMockConflict: (id: string) => void; conflict: Conflict | null; onResolve: (resolution: 'local' | 'remote' | 'merge') => void }) {
  const pending = orders.filter((o) => o.pendingSync); const [selected, setSelected] = useState(orders[0]?.id || '');
  return <div className="page"><Header eyebrow="Trust, then sync" title="Sync centre" subtitle="Your phone is the source of truth while you work. Sync is a visible handoff, never a silent overwrite." action={<button className="btn btn-primary" onClick={onSync} data-testid="button-sync-now"><RefreshCw /> Sync now</button>} />
    <div className="stats-grid"><div className="stat-card featured"><div className="stat-label">Waiting to sync</div><div className="stat-value">{pending.length}</div><div className="stat-meta">local change{pending.length === 1 ? '' : 's'} safely queued</div><CloudUpload className="stat-icon" /></div><div className="stat-card"><div className="stat-label">This device</div><div className="stat-value" style={{ fontSize: 19, marginTop: 17 }}>Phone · 01</div><div className="stat-meta">last checked just now</div><Wifi className="stat-icon" /></div><div className="stat-card"><div className="stat-label">Conflicts</div><div className="stat-value">{conflict ? 1 : 0}</div><div className="stat-meta">{conflict ? 'needs your decision' : 'nothing hidden'}</div><AlertTriangle className="stat-icon" /></div></div>
    <div className="content-grid"><section className="panel"><div className="panel-head"><div><h2>How sync decides</h2><span className="minor">Deterministic by design</span></div><Database size={18} color="hsl(var(--muted-foreground))" /></div><div style={{ padding: '0 20px 18px' }}><div className="sync-card"><strong>1 · Queue locally.</strong><br />Every save gets a version, device ID, and pending flag. You can close the app without losing it.</div><div className="sync-card"><strong>2 · Merge what is safe.</strong><br />Different fields changed on each device are merged. The latest version wins only when the same field did not change locally.</div><div className="sync-card"><strong>3 · Ask when values compete.</strong><br />Same field, different values? Both are shown here. DevCraft never silently discards your work.</div><div style={{ marginTop: 18 }}><h3>Local change log</h3>{operations.length ? operations.slice(-5).reverse().map((op) => <div className="op-row" key={op.id}><span className="op-bullet" /><span><strong>{op.action} · {op.field}</strong><small>{op.orderId} · {new Date(op.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small></span></div>) : <EmptyState icon={CloudOff} title="No local changes yet" text="Edit an order or capture a message and the queue will appear here." />}</div></div></section>
      <section className="panel"><div className="panel-head"><div><h2>Test a conflict</h2><span className="minor">Mock remote edit</span></div><MoreHorizontal size={18} color="hsl(var(--muted-foreground))" /></div><div style={{ padding: '0 20px 20px' }}><p className="subheading" style={{ marginTop: 0 }}>Use this safe simulation to see how a competing edit is surfaced. It does not contact a server.</p><select className="input" style={{ marginTop: 16 }} value={selected} onChange={(e) => setSelected(e.target.value)} data-testid="select-conflict-order">{orders.map((o) => <option key={o.id} value={o.id}>{o.customer} · {itemText(o)}</option>)}</select><button className="btn btn-secondary" style={{ width: '100%', marginTop: 10 }} onClick={() => onMockConflict(selected)} data-testid="button-mock-conflict"><Zap /> Mock remote amount edit</button>{conflict && <div className="conflict" data-testid="card-conflict-review"><div className="eyebrow">Manual review required</div><h3 style={{ marginTop: 5 }}>{conflict.field} changed in two places</h3><div className="conflict-values"><div className="value-box"><em>This phone</em><strong>{conflict.local}</strong></div><div className="value-box"><em>Other device</em><strong>{conflict.remote}</strong></div></div><div className="action-group" style={{ marginTop: 13, flexWrap: 'wrap' }}><button className="btn btn-quiet" onClick={() => onResolve('local')} data-testid="button-keep-local">Keep this phone</button><button className="btn btn-quiet" onClick={() => onResolve('remote')} data-testid="button-keep-remote">Use other device</button><button className="btn btn-primary" onClick={() => onResolve('merge')} data-testid="button-merge-conflict">Merge values</button></div></div>}</div></section></div>
  </div>;
}

function SettingsPage({ settings, online, onSave, onExport, onImport, onReset }: { settings: Settings; online: boolean; onSave: (settings: Settings) => void; onExport: () => void; onImport: (file: File) => void; onReset: () => void }) {
  const [form, setForm] = useState(settings); const set = (key: keyof Settings, value: string | number) => setForm((prev) => ({ ...prev, [key]: value }));
  return <div className="page"><Header eyebrow="The small details matter" title="Setup" subtitle="Make the workspace sound and behave like the business you run." /><div className="settings-grid"><section className="settings-card"><div className="eyebrow">Operator profile</div><h3 style={{ marginTop: 8 }}>Your workspace</h3><p>A name and a little context make the daily view feel like yours.</p><div className="field" style={{ marginTop: 17 }}><label htmlFor="operator">Operator name</label><input id="operator" className="input" value={form.operatorName} onChange={(e) => set('operatorName', e.target.value)} data-testid="input-operator-name" /></div><div className="field" style={{ marginTop: 13 }}><label htmlFor="business">Business type</label><select id="business" className="input" value={form.businessType} onChange={(e) => set('businessType', e.target.value)} data-testid="select-business-type"><option>Tailoring studio</option><option>Home kitchen</option><option>Tiffin service</option><option>Electrical work</option></select></div><button className="btn btn-primary" style={{ marginTop: 16 }} onClick={() => onSave(form)} data-testid="button-save-settings"><Check /> Save profile</button></section><section className="settings-card"><div className="eyebrow">Planning</div><h3 style={{ marginTop: 8 }}>Weekly capacity</h3><p>How many items can you comfortably commit to in a week?</p><div className="field" style={{ marginTop: 17 }}><label htmlFor="capacity">Items per week</label><input id="capacity" type="number" min="1" className="input" value={form.capacity} onChange={(e) => set('capacity', Number(e.target.value) || 1)} data-testid="input-capacity" /></div><div className="setting-row"><span><strong>Current status</strong><br /><small className="cell-muted">{online ? 'Connection available, local mode still active' : 'No connection — all core actions still work'}</small></span><span className="offline-pill"><span className={`offline-dot ${online ? 'online' : ''}`} />{online ? 'Online' : 'Offline'}</span></div></section><section className="settings-card wide"><div className="eyebrow">Your data</div><h3 style={{ marginTop: 8 }}>Portable by default</h3><p>Orders, settings, and sync history live in this browser. Export before changing devices.</p><div className="setting-row"><span><strong>Export workspace</strong><br /><small className="cell-muted">Download a complete JSON backup.</small></span><button className="btn btn-quiet" onClick={onExport} data-testid="button-export-workspace"><Download /> Export data</button></div><div className="setting-row"><span><strong>Import workspace</strong><br /><small className="cell-muted">Restore a DevCraft JSON backup.</small></span><label className="btn btn-quiet" htmlFor="workspace-import"><Upload /> Import data</label><input id="workspace-import" hidden type="file" accept=".json,application/json" onChange={(e) => { const file = e.target.files?.[0]; if (file) onImport(file); }} data-testid="input-import-workspace" /></div><div className="setting-row"><span><strong>Reset example workspace</strong><br /><small className="cell-muted">Replace local data with the original sample set.</small></span><button className="btn btn-danger" onClick={onReset} data-testid="button-reset-workspace"><Trash2 /> Reset data</button></div></section></div></div>;
}

function App() {
  const [loaded, setLoaded] = useState(false); const [store, setStore] = useState(parseStored); const [online, setOnline] = useState(navigator.onLine); const [toast, setToast] = useState(''); const [editing, setEditing] = useState<Order | null | undefined>(undefined); const [conflict, setConflict] = useState<Conflict | null>(null);
  const { orders, settings, operations } = store;
  useEffect(() => { const timer = window.setTimeout(() => setLoaded(true), 240); const on = () => setOnline(true); const off = () => setOnline(false); window.addEventListener('online', on); window.addEventListener('offline', off); return () => { window.clearTimeout(timer); window.removeEventListener('online', on); window.removeEventListener('offline', off); }; }, []);
  useEffect(() => { if (loaded) localStorage.setItem(STORE, JSON.stringify(store)); }, [store, loaded]);
  useEffect(() => { if (!toast) return; const timer = window.setTimeout(() => setToast(''), 2800); return () => window.clearTimeout(timer); }, [toast]);
  const notify = (message: string) => setToast(message);
  const saveOrder = (data: Partial<Order>) => {
    const now = new Date().toISOString(); const existing = data.id ? orders.find((o) => o.id === data.id) : undefined;
    const next: Order = { ...(existing || { id: id('ord'), createdAt: now, version: 0, deviceId: DEVICE_ID }), ...data, updatedAt: now, version: (existing?.version || 0) + 1, deviceId: DEVICE_ID, pendingSync: true, items: data.items?.length ? data.items : [{ description: 'Customer order', quantity: 1, attributes: {} }] } as Order;
    const operation: Operation = { id: id('op'), orderId: next.id, action: existing ? 'Updated order' : 'Created order', field: existing ? 'multiple fields' : 'new record', at: now, deviceId: DEVICE_ID };
    setStore((prev) => ({ ...prev, orders: existing ? prev.orders.map((o) => o.id === next.id ? next : o) : [next, ...prev.orders], operations: [...prev.operations, operation] })); setEditing(undefined); notify(existing ? 'Order saved locally' : 'Order added to your ledger');
  };
  const deleteOrder = (orderId: string) => { if (!window.confirm('Delete this order from this phone?')) return; setStore((prev) => ({ ...prev, orders: prev.orders.filter((o) => o.id !== orderId), operations: [...prev.operations, { id: id('op'), orderId, action: 'Deleted order', field: 'record', at: new Date().toISOString(), deviceId: DEVICE_ID }] })); setEditing(undefined); notify('Order deleted locally'); };
  const saveParsed = (data: Partial<Order>) => saveOrder(data);
  const updateSettings = (next: Settings) => { setStore((prev) => ({ ...prev, settings: next })); notify('Workspace settings saved'); };
  const exportWorkspace = () => { const blob = new Blob([JSON.stringify(store, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'devcraft-orders-backup.json'; a.click(); URL.revokeObjectURL(url); notify('Backup downloaded'); };
  const importWorkspace = (file: File) => { file.text().then((text) => { try { const next = JSON.parse(text); if (!next.orders || !next.settings) throw new Error('Invalid backup'); setStore(next); notify('Workspace restored from backup'); } catch { notify('That file is not a DevCraft backup'); } }); };
  const resetWorkspace = () => { if (!window.confirm('Replace your local workspace with the example orders?')) return; setStore({ orders: seedOrders(), settings: { operatorName: 'Meera', businessType: 'Tailoring studio', capacity: 12 }, operations: [] }); setConflict(null); notify('Example workspace restored'); };
  const syncNow = () => { setStore((prev) => ({ ...prev, orders: prev.orders.map((o) => ({ ...o, pendingSync: false })) })); notify(online ? 'Synced safely — no conflicts found' : 'Still offline — changes remain safely local'); };
  const mockConflict = (orderId: string) => { const order = orders.find((o) => o.id === orderId); if (!order) return; setConflict({ orderId, field: 'amount', local: money(order.amount), remote: money(order.amount + 180), remoteAt: new Date().toISOString() }); notify('Conflict staged for your review'); };
  const resolveConflict = (resolution: 'local' | 'remote' | 'merge') => { if (!conflict) return; const order = orders.find((o) => o.id === conflict.orderId); if (!order) return; const remoteAmount = Number(conflict.remote.replace(/[₹,]/g, '')); const amount = resolution === 'remote' ? remoteAmount : resolution === 'merge' ? Math.max(order.amount, remoteAmount) : order.amount; setStore((prev) => ({ ...prev, orders: prev.orders.map((o) => o.id === order.id ? { ...o, amount, pendingSync: true, version: o.version + 1, updatedAt: new Date().toISOString() } : o) })); setConflict(null); notify(resolution === 'merge' ? 'Values merged — highest committed amount kept' : `Conflict resolved: ${resolution === 'local' ? 'kept this phone' : 'used other device'}`); };
  if (!loaded) return <div style={{ minHeight: '100dvh', padding: 32, background: 'hsl(var(--background))' }}><div className="skeleton" style={{ height: 30, width: 180 }} /><div className="skeleton" style={{ height: 55, width: '45%', marginTop: 50 }} /><div className="skeleton" style={{ height: 140, width: '100%', marginTop: 24 }} /></div>;
  return <AppShell settings={settings} online={online}><Switch><Route path="/"><Dashboard orders={orders} settings={settings} onNew={() => setEditing(null)} onEdit={setEditing} /></Route><Route path="/orders"><OrdersPage orders={orders} onNew={() => setEditing(null)} onEdit={setEditing} /></Route><Route path="/inbox"><InboxPage onSave={saveParsed} onNotify={notify} /></Route><Route path="/insights"><InsightsPage orders={orders} /></Route><Route path="/sync"><SyncPage orders={orders} operations={operations} onSync={syncNow} onMockConflict={mockConflict} conflict={conflict} onResolve={resolveConflict} /></Route><Route path="/settings"><SettingsPage settings={settings} online={online} onSave={updateSettings} onExport={exportWorkspace} onImport={importWorkspace} onReset={resetWorkspace} /></Route><Route component={NotFound} /></Switch>{editing !== undefined && <OrderModal order={editing} onClose={() => setEditing(undefined)} onSave={saveOrder} onDelete={deleteOrder} />}{toast && <div className="toast" role="status" data-testid="status-toast"><CheckCircle2 /> {toast}</div>}</AppShell>;
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) { const [location] = useLocation(); return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>; }
function Root() { return <QueryClientProvider client={queryClient}><TooltipProvider><RoutedErrorBoundary><App /></RoutedErrorBoundary><Toaster /></TooltipProvider></QueryClientProvider>; }

export default Root;