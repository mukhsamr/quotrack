<script lang="ts">
  import {
    Alert, Avatar, Badge, Button, Card, Checkbox, ConfirmDialog, Field, Input, MobileList, Modal, Progress, Skeleton, Switch, ThemeToggle,
    applyTheme, storedTheme
  } from '@nqmcreative/ui-matte';
  import logo from '$lib/assets/favicon.svg';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import CalendarDays from '@lucide/svelte/icons/calendar-days';
  import Clock from '@lucide/svelte/icons/clock';
  import Hourglass from '@lucide/svelte/icons/hourglass';
  import Inbox from '@lucide/svelte/icons/inbox';
  import Link2 from '@lucide/svelte/icons/link-2';
  import Plus from '@lucide/svelte/icons/plus';
  import LogOut from '@lucide/svelte/icons/log-out';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import Unplug from '@lucide/svelte/icons/unplug';
  import Wallet from '@lucide/svelte/icons/wallet';
  import { onMount } from 'svelte';
  import { fromAction } from 'svelte/attachments';
  import { deserialize, enhance } from '$app/forms';
  import type { SubmitFunction } from '@sveltejs/kit';
  import type { ActionData, PageData } from './$types';
  import type { AccountDashboard, QuotaWindow } from '../lib/quota';
  import { sessionAwaitingUse } from '../lib/quota';

  let { data, form }: { data: PageData; form: ActionData } = $props();
  let refreshResult = $state.raw<{ source: PageData; accounts: AccountDashboard[]; error: string | null } | null>(null);
  let accounts = $derived(refreshResult?.source === data ? refreshResult.accounts : data.accounts);
  let refreshError = $derived(refreshResult?.source === data ? refreshResult.error : null);
  let active = $state<string | null>(null);
  let refreshing = $derived(active === 'refresh');
  const pageOpenedAt = Date.now();
  let now = $state(pageOpenedAt);
  let confirmation = $state<{ action: 'logout' } | { action: 'disconnect'; id: string; label: string } | null>(null);
  let confirmationOpen = $state(false);
  let confirmationForm = $state<HTMLFormElement>();
  let connectOpen = $state(false);
  const sampleAccounts = [
    { label: 'Akun kerja', email: 'kerja@example.com', tone: 'brand', sessionUsed: 24, weeklyUsed: 58, credits: 1, enabled: true },
    { label: 'Akun pribadi', email: 'pribadi@example.com', tone: 'violet', sessionUsed: 88, weeklyUsed: 32, credits: 0, enabled: false }
  ] as const;
  const sampleCredit = { grantedAt: pageOpenedAt - 2 * 86_400_000, expiresAt: pageOpenedAt + 5 * 86_400_000 };

  onMount(() => { applyTheme(storedTheme()); });

  async function refreshAccounts(signal?: AbortSignal) {
    if (active || !accounts?.length) return;
    const source = data;
    const previous = accounts;
    active = 'refresh';
    try {
      const response = await fetch('?/refresh', {
        method: 'POST',
        headers: { accept: 'application/json', 'x-sveltekit-action': 'true' },
        body: new URLSearchParams(),
        signal,
        redirect: 'error'
      });
      const result = deserialize<{ accounts: AccountDashboard[]; error: string | null }, { error: string }>(await response.text());
      if (result.type === 'success' && result.data) {
        refreshResult = { source, ...result.data };
      } else if (result.type === 'failure' && result.data) {
        refreshResult = { source, accounts: previous, error: result.data.error };
      } else {
        throw new Error('Pembaruan kuota gagal.');
      }
    } catch {
      if (!signal?.aborted) refreshResult = { source, accounts: previous, error: 'Kuota gagal diperbarui. Coba lagi.' };
    } finally {
      active = null;
    }
  }

  onMount(() => {
    const controller = new AbortController();
    const timer = setInterval(() => {
      if (!document.hidden && !connectOpen && !confirmationOpen && !data.pendingOAuth) {
        void refreshAccounts(controller.signal);
      }
    }, 30_000);

    return () => {
      clearInterval(timer);
      controller.abort();
    };
  });

  const submit: SubmitFunction<Record<string, unknown> | undefined, Record<string, unknown> | undefined> = ({ formData, cancel, action: target }) => {
    if (active) { cancel(); return; }
    const action = formData.get('action');
    active = action ? formData.get('account') + ':' + action : target.search.slice(2);
    return async ({ update }) => {
      try { await update(); } finally { active = null; }
    };
  };

  $effect(() => {
    const timer = setInterval(() => { now = Date.now(); }, 1000);
    return () => clearInterval(timer);
  });

  const dateFormatter = new Intl.DateTimeFormat('id-ID', {
    weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta'
  });

  const timeFormatter = new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Jakarta'
  });

  const creditDateFormatter = new Intl.DateTimeFormat('id-ID', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta'
  });

  function creditDate(timestamp: number | null) {
    return timestamp ? creditDateFormatter.format(timestamp) + ' · ' + timeFormatter.format(timestamp) + ' WIB' : 'Belum tersedia';
  }

  function date(timestamp: number | null) {
    return timestamp ? dateFormatter.format(timestamp) : 'Belum tersedia';
  }

  function dateTime(timestamp: number) {
    return date(timestamp) + ' · ' + timeFormatter.format(timestamp) + ' WIB';
  }

</script>


<svelte:head>
  <title>Quotrack · Kuota Codex</title>
  <meta name="description" content="Pantau penggunaan dan waktu reset kuota Codex." />
</svelte:head>

{#snippet resetBalance(balance: number | null | undefined)}
  <div class="flex flex-wrap items-center justify-between gap-2">
    <h3 class="flex items-center gap-2 text-sm font-medium">
      <Wallet size={16} aria-hidden="true" class="text-text-muted" /> Bank reset
    </h3>
    <Badge tone={(balance ?? 0) > 0 ? 'success' : 'neutral'} class={(balance ?? 0) > 0 ? '' : 'bg-bg-inset! text-text-muted!'}>
      {balance ?? '—'} kredit tersedia
    </Badge>
  </div>
{/snippet}

{#snippet creditDateValue(timestamp: number | null)}
  {#if timestamp}
    <time datetime={new Date(timestamp).toISOString()}>{creditDate(timestamp)}</time>
  {:else}
    {creditDate(timestamp)}
  {/if}
{/snippet}

{#snippet creditList(credits: { grantedAt: number | null; expiresAt: number | null }[], detailsAvailable: boolean)}
  <MobileList variant="inset" class="mt-2" aria-label="Daftar kredit reset">
    {#if credits.length}
      {#each credits as credit}
        {const hoursLeft = $derived(credit.expiresAt ? Math.max(0, Math.floor((credit.expiresAt - now) / 3_600_000)) : 0)}
        <li class="grid grid-cols-[minmax(0,1fr)_minmax(0,0.75fr)] items-center gap-3 px-3 py-3 text-xs sm:px-4">
          <div class="grid gap-2 text-text-secondary">
            <div class="flex items-start gap-2">
              <CalendarDays size={14} class="shrink-0 text-text-muted" aria-hidden="true" />
              <span><span class="block text-text-muted">Diberikan</span>{@render creditDateValue(credit.grantedAt)}</span>
            </div>
            <div class="flex items-start gap-2">
              <Clock size={14} class="shrink-0 text-text-muted" aria-hidden="true" />
              <span><span class="block text-text-muted">Kedaluwarsa</span>{@render creditDateValue(credit.expiresAt)}</span>
            </div>
          </div>
          <div class="grid min-w-0 gap-1 border-l border-hairline pl-3 text-right">
            <span class="flex items-center justify-end gap-1 text-text-muted">
              <Hourglass size={13} class="shrink-0" aria-hidden="true" /> Sisa waktu
            </span>
            {#if credit.expiresAt && credit.expiresAt > now}
              <span class="font-heading text-lg leading-tight font-semibold tabular-nums sm:text-xl">
                {hoursLeft ? `${Math.floor(hoursLeft / 24)} hari ${hoursLeft % 24} jam` : '< 1 jam'}
              </span>
            {:else}
              <span class="text-sm font-medium">{credit.expiresAt ? 'Sudah kedaluwarsa' : 'Belum tersedia'}</span>
            {/if}
          </div>
        </li>
      {/each}
    {:else}
      <li class="grid justify-items-center gap-2 px-4 py-4 text-center text-sm text-text-muted">
        <Inbox size={20} aria-hidden="true" />
        <span>{detailsAvailable ? 'Belum ada kredit reset' : 'Rincian kredit belum tersedia'}</span>
      </li>
    {/if}
  </MobileList>
{/snippet}

{#snippet connectForm()}
  <form class="grid gap-4" method="POST" action="?/connect">
    <Field for="account-label" label="Nama akun">
      <Input id="account-label" name="label" size="lg" maxlength={80} placeholder="Contoh: Akun kerja" required />
    </Field>
    <Button type="submit" size="lg" block>
      {#snippet icon()}<Link2 />{/snippet}
      {data.manualOAuth ? 'Mulai login Codex' : 'Hubungkan Codex'}
    </Button>
  </form>
{/snippet}

{#snippet resetDuration(minutes: number)}
  {const days = $derived(Math.floor(minutes / 1440))}
  {const hours = $derived(Math.floor(minutes / 60) % 24)}
  {const remainder = $derived(minutes % 60)}
  {[days > 0 && `${days} hari`, hours > 0 && `${hours} jam`, remainder > 0 && `${remainder} menit`].filter(Boolean).join(' ') || '0 menit'}
{/snippet}

{#snippet quota(label: '5 jam' | '1 pekan', window: QuotaWindow | null | undefined, sampleMinutes?: number, loading = false, awaitingUse = false)}
  {const available = $derived(window ? Math.min(100, Math.max(0, 100 - window.used)) : null)}
  {const tone = $derived(available === null || available > 50 ? 'brand' : available > 20 ? 'warning' : 'danger')}
  <div class="grid grid-rows-[1fr_auto] border border-hairline bg-bg-alt" aria-busy={loading}>
    <div class="relative isolate grid content-start gap-3 overflow-hidden p-3 sm:p-4">
      {#if label === '5 jam'}
        <Clock size={104} strokeWidth={1.5} class="pointer-events-none absolute -top-7 -right-6 -z-10 text-text-muted/15" aria-hidden="true" />
      {:else}
        <CalendarDays size={104} strokeWidth={1.5} class="pointer-events-none absolute -top-7 -right-6 -z-10 text-text-muted/15" aria-hidden="true" />
      {/if}
    <h3 class="text-sm font-normal text-text-secondary">
      {label}
    </h3>
    {#if loading}
      <div class="flex min-h-9 items-center"><Skeleton width="5rem" height="1.5rem" /></div>
    {:else}
    <p class="flex min-h-9 flex-wrap items-baseline gap-x-2">
      {#if available !== null}
        <span class={['font-heading text-2xl leading-none font-semibold tracking-tight tabular-nums sm:text-3xl', { 'text-danger': tone === 'danger', 'text-warning': tone === 'warning' }]}>
          {Number(available.toFixed(1))}%
        </span>
        <span class="text-xs text-text-muted">tersisa</span>
      {:else}
        <span class="text-sm leading-tight font-medium text-text-muted">Belum tersedia</span>
      {/if}
    </p>
    {/if}
    {#if loading}
      <Skeleton height="0.5rem" />
    {:else if window}
      <Progress value={available ?? 0} {tone} size="md" label={'Sisa kuota ' + label} class="[&>div:first-child]:sr-only" />
    {:else}
      <div class="h-2 bg-bg-inset" aria-hidden="true"></div>
    {/if}
    </div>
    <footer class="border-t border-hairline px-3 py-2 text-xs font-medium text-text-secondary tabular-nums sm:px-4" aria-label="Waktu tersisa sampai reset">
      {#if loading}
        <Skeleton width="7rem" />
      {:else if sampleMinutes !== undefined}
        {@render resetDuration(sampleMinutes)}
      {:else if awaitingUse}
        Sesi belum dimulai
      {:else if window?.resetAt}
        {const minutes = $derived(Math.max(0, Math.ceil((window.resetAt - now) / 60_000)))}
        <time datetime={new Date(window.resetAt).toISOString()}>{@render resetDuration(minutes)}</time>
      {:else}
        —
      {/if}
    </footer>
  </div>
{/snippet}

{#if accounts}
<header class="border-b border-hairline bg-bg">
  <div class="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
    <a href="/" class="inline-flex items-center gap-3 font-heading text-lg font-semibold">
      <img src={logo} alt="" width="36" height="36" class="size-9 shrink-0" />
      Quotrack
    </a>

    <div class="flex items-center gap-2">
      <ThemeToggle class="bg-bg-alt! text-text-secondary!" />
      <Button
        type="button" variant="ghost" tone="neutral" size="md" class="text-text-secondary!" aria-label="Keluar dari dashboard"
        disabled={!!active}
        onclick={() => { confirmation = { action: 'logout' }; confirmationOpen = true; }}
      >
        {#snippet icon()}<LogOut />{/snippet}
        Keluar
      </Button>
    </div>
  </div>
</header>
{/if}

{#if !accounts}
<main class="grid min-h-dvh place-items-center bg-bg-alt bg-[radial-gradient(ellipse_at_top,var(--color-brand-light),transparent_55%)] px-4 py-8 sm:px-6">
  <Card padded={false} class="w-full max-w-md border-t-4! border-t-brand!">
    <div class="p-6 sm:p-10">
      <div class="mb-7 grid justify-items-center gap-3 text-center">
        <img src={logo} alt="" width="52" height="52" class="mb-1 size-13" />
        <h1 class="text-2xl leading-tight sm:text-3xl">
          {data.configured ? 'Masuk ke Quotrack' : 'Konfigurasi Worker'}
        </h1>
        {#if data.configured}
          <p class="text-sm text-text-muted">Masukkan kunci akses untuk membuka dashboard kuota Codex.</p>
        {/if}
      </div>

      {#if data.configured}
        <form class="grid gap-5" method="POST" action="?/login" {@attach fromAction(enhance, () => submit)}>
          {#if form?.error}<Alert tone="danger">{form.error}</Alert>{/if}
          <Field for="secret" label="Kunci akses dashboard">
            <Input id="secret" name="secret" type="password" autocomplete="current-password" size="lg" required />
          </Field>
          <Button type="submit" size="lg" loading={active === 'login'} disabled={!!active} block>
            Masuk
          </Button>
        </form>
      {:else}
        <p class="text-text-secondary">
          Worker memerlukan binding <code class="font-mono text-sm">TRACKER</code>,
          <code class="font-mono text-sm">DASHBOARD_SECRET</code> yang terisi,
          dan <code class="font-mono text-sm">TOKEN_KEY</code> dalam format Base64 untuk kunci 32 byte.
        </p>
      {/if}
    </div>
  </Card>
</main>
{:else}
<main class="grow bg-bg-alt">
<div class={['mx-auto px-4 pt-7 pb-12 sm:px-6 sm:pt-10', !accounts.length && data.pendingOAuth ? 'max-w-2xl' : 'max-w-6xl']}>
  {#if accounts.length || !data.pendingOAuth}
  <div class="mb-6 grid items-start gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
    <div class="space-y-1">
      <h1 class="text-3xl leading-tight sm:text-4xl">Kuota Codex</h1>
      <p class="text-sm text-text-muted">{accounts.length ? accounts.length + ' akun terhubung' : 'Contoh akun Codex'}</p>
    </div>
    <div class="flex flex-wrap gap-2">
      {#if accounts.length}
          <Button type="button" size="lg" variant="soft" tone="neutral" iconOnly aria-label="Perbarui semua kuota" title="Perbarui semua kuota" loading={refreshing} disabled={!!active} onclick={() => refreshAccounts()}>
            {#snippet icon()}<RefreshCw />{/snippet}
          </Button>
      {/if}
      {#if data.oauthReady}
        <Button type="button" size="lg" class="font-medium!" aria-haspopup="dialog" onclick={() => { connectOpen = true; }}>
          {#snippet icon()}<Plus />{/snippet}
          Tambah akun
        </Button>
      {/if}
    </div>
  </div>
  {/if}

  {#if form?.error}<Alert class="mb-6" tone="danger">{form.error}</Alert>{/if}
  {#if refreshError}<Alert class="mb-6" tone="danger" role="status">{refreshError}</Alert>{/if}

  {#if !data.oauthReady}
    <Alert class="mb-6" tone="warning">Callback browser Codex belum dikonfigurasi pada Worker ini.</Alert>
  {/if}

  {#if data.pendingOAuth}
    <section class="mb-6" aria-labelledby="pending-codex">
      <Card>
        <div class="grid gap-4">
          <svelte:element this={accounts.length ? 'h2' : 'h1'} id="pending-codex" class="text-xl wrap-anywhere">Sambungkan {data.pendingOAuth.label} ke Codex</svelte:element>
          <div>
            <Button href={data.pendingOAuth.url} target="_blank" rel="noopener noreferrer" variant="outline">
              {#snippet icon()}<Link2 />{/snippet}
              Buka login OpenAI
            </Button>
          </div>
          <form class={['grid gap-3', accounts.length && 'sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start']} method="POST" action="?/complete" {@attach fromAction(enhance, () => submit)}>
            <div>
              <Field for="codex-callback" label="URL callback Codex">
                <Input id="codex-callback" name="callback" type="url" maxlength={4096} autocomplete="off" spellcheck={false} required aria-describedby="codex-callback-help" />
              </Field>
              <p id="codex-callback-help" class="mt-2 text-sm text-text-muted">
                Setelah masuk ke OpenAI, salin URL lengkap dari bilah alamat tab yang membuka 127.0.0.1, meskipun halaman itu gagal dimuat. Tempel URL di sini.
              </p>
            </div>
            <Button type="submit" size="lg" class={accounts.length ? 'sm:mt-7' : ''} loading={active === 'complete'} disabled={!!active}>
              Selesaikan sambungan
            </Button>
          </form>
        </div>
      </Card>
    </section>
  {/if}

  {#if !accounts.length && !data.pendingOAuth}
    <ul class="grid gap-4 md:grid-cols-2 lg:gap-5" aria-label="Contoh akun Codex">
      {#each sampleAccounts as sample (sample.label)}
      <li class="min-w-0">
        <Card class="h-full">
          {#snippet header()}
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-3">
                <Avatar name={sample.label} size="md" tone={sample.tone} aria-hidden="true" />
                <div class="min-w-0">
                  <h2 class="text-lg leading-tight font-medium">{sample.label}</h2>
                  <p class="mt-1 text-xs text-text-muted wrap-anywhere">{sample.email}</p>
                </div>
              </div>
              <Button type="button" size="md" variant="soft" tone="neutral" class="w-10 px-0!" aria-label="Perbarui kuota" disabled>
                {#snippet icon()}<RefreshCw />{/snippet}
              </Button>
            </div>
          {/snippet}
          <div class="grid grid-cols-2 gap-2 sm:gap-3">
            {@render quota('1 pekan', { name: '1 pekan', used: sample.weeklyUsed, resetAt: null, seconds: null }, 72 * 60)}
            {@render quota('5 jam', { name: '5 jam', used: sample.sessionUsed, resetAt: null, seconds: null }, 2 * 60)}
          </div>
          <section class="mt-6">
            {@render resetBalance(sample.credits)}
            {@render creditList(sample.credits ? [sampleCredit] : [], true)}
          </section>
          {#snippet footer()}
            <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <Switch checked={sample.enabled} label="Auto-ping" size="sm" class="min-h-10 items-center!" disabled />
              <Button type="button" variant="ghost" tone="danger" size="sm" class="min-h-10" disabled>
                {#snippet icon()}<Unplug />{/snippet}
                Keluar Codex
              </Button>
            </div>
          {/snippet}
        </Card>
      </li>
      {/each}
    </ul>
  {:else if accounts.length}
    <ul class="grid gap-4 md:grid-cols-2 lg:gap-5" aria-label="Akun Codex">
      {#each accounts as dashboard (dashboard.id)}
        <li class="min-w-0">
          <Card class="h-full">
            {#snippet header()}
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="flex min-w-0 flex-[1_1_12rem] items-start gap-3">
                  <Avatar src={dashboard.avatarUrl} name={dashboard.label} size="md" tone="neutral" class="shrink-0" aria-hidden="true" />
                  <div class="min-w-0 space-y-1">
                    <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <h2 class="text-lg leading-tight font-medium wrap-anywhere">{dashboard.label}</h2>
                      {#if dashboard.snapshot?.plan}<Badge tone="neutral">{dashboard.snapshot.plan}</Badge>{/if}
                    </div>
                    <p class="text-xs text-text-secondary wrap-anywhere" title={dashboard.snapshot?.checkedAt ? 'Terakhir diperbarui ' + dateTime(dashboard.snapshot.checkedAt) : 'Belum ada pembacaan kuota'}>{dashboard.email ?? 'Email belum tersedia'}</p>
                  </div>
                </div>
              </div>
            {/snippet}

            {#if dashboard.notice}<Alert class="mb-4" tone="info" role="status">{dashboard.notice}</Alert>{/if}

            <div class="grid grid-cols-2 gap-2 sm:gap-3">
              {@render quota('1 pekan', dashboard.snapshot?.weekly, undefined, refreshing)}
              {@render quota('5 jam', dashboard.snapshot?.session, undefined, refreshing,
                sessionAwaitingUse(dashboard.snapshot?.session, dashboard.snapshot?.checkedAt ?? 0))}
            </div>

            <section class="mt-6 space-y-2">
              {@render resetBalance(dashboard.bank?.balance)}
              {@render creditList(dashboard.bank?.credits ?? [], dashboard.bank?.detailsAvailable ?? false)}

              {#if (dashboard.bank?.balance ?? 0) > 0}
                <details class="group">
                  <summary class="flex min-h-10 w-fit cursor-pointer list-none items-center gap-2 text-sm font-medium text-brand [&::-webkit-details-marker]:hidden">
                    Gunakan kredit reset
                    <ChevronDown size={16} aria-hidden="true" class="motion-safe:transition-transform group-open:rotate-180" />
                  </summary>
                  <form class="mt-2 grid justify-items-start gap-3" method="POST" action="?/tracker" {@attach fromAction(enhance, () => submit)}>
                    <input type="hidden" name="account" value={dashboard.id} />
                    <input type="hidden" name="id" value={data.redeemId} />
                    <Checkbox name="confirm" value="yes" required label="Saya setuju memakai satu kredit untuk mereset kuota." />
                    <Button type="submit" name="action" value="redeem" size="md" loading={active === dashboard.id + ':redeem'} disabled={!!active}>
                      Konfirmasi penggunaan kredit
                    </Button>
                  </form>
                </details>
              {/if}
            </section>

            {#snippet footer()}
              <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <form method="POST" action="?/tracker" {@attach fromAction(enhance, () => submit)}>
                  <input type="hidden" name="account" value={dashboard.id} />
                  <Switch
                    type="submit" name="action" value={dashboard.enabled ? 'disable' : 'enable'}
                    bind:checked={() => dashboard.enabled, () => {}}
                    label="Auto-ping" size="sm" class="min-h-10 items-center! [&>button]:before:absolute [&>button]:before:-inset-y-3 [&>button]:before:inset-x-0" disabled={!!active}
                  />
                  {#if dashboard.enabled && sessionAwaitingUse(dashboard.snapshot?.session, dashboard.snapshot?.checkedAt ?? 0)}
                    <Button type="submit" name="action" value="test-ping" size="sm" variant="ghost" disabled={!!active}>
                      Coba auto-ping
                    </Button>
                  {/if}
                </form>
                <Button
                  type="button" variant="ghost" tone="danger" size="sm"
                  class="min-h-10 text-danger! hover:bg-danger-light!"
                  aria-label="Keluar dari akun Codex"
                  loading={active === dashboard.id + ':disconnect'} disabled={!!active}
                  onclick={() => {
                    confirmation = { action: 'disconnect', id: dashboard.id, label: dashboard.label };
                    confirmationOpen = true;
                  }}
                >
                  {#snippet icon()}<Unplug />{/snippet}
                  Keluar Codex
                </Button>
              </div>
            {/snippet}
          </Card>
        </li>
      {/each}
    </ul>
  {/if}
</div>
</main>
{/if}

{#if accounts && data.oauthReady}
  <Modal bind:open={connectOpen} title="Tambah akun Codex" size="sm">
    {@render connectForm()}
  </Modal>
{/if}

{#if confirmation && accounts}
  <form
    hidden method="POST" action={confirmation.action === 'logout' ? '?/logout' : '?/tracker'}
    bind:this={confirmationForm} {@attach fromAction(enhance, () => submit)}
  >
    <input type="hidden" name="action" value={confirmation.action} />
    <input type="hidden" name="confirm" value="yes" />
    {#if confirmation.action === 'disconnect'}
      <input type="hidden" name="account" value={confirmation.id} />
    {/if}
  </form>

  <ConfirmDialog
    bind:open={confirmationOpen}
    title={confirmation.action === 'logout' ? 'Keluar dari Quotrack?' : 'Keluar dari akun Codex?'}
    description={confirmation.action === 'logout'
      ? 'Anda perlu memasukkan kunci akses untuk membuka dashboard kembali.'
      : `Sambungan dan data kuota untuk akun ${confirmation.label} akan dihapus.`}
    tone={confirmation.action === 'logout' ? 'neutral' : 'danger'}
    confirmLabel={confirmation.action === 'logout' ? 'Keluar' : 'Keluar Codex'}
    cancelLabel="Batal"
    onconfirm={() => confirmationForm?.requestSubmit()}
  />
{/if}
