<script lang="ts">
  import {
    Alert, Avatar, Badge, Button, Card, Checkbox, ConfirmDialog, EmptyState, Field, Input, Progress, Switch, ThemeToggle,
    applyTheme, storedTheme
  } from '@nqmcreative/ui-matte';
  import Activity from '@lucide/svelte/icons/activity';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Link2 from '@lucide/svelte/icons/link-2';
  import Plus from '@lucide/svelte/icons/plus';
  import LogOut from '@lucide/svelte/icons/log-out';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import Unplug from '@lucide/svelte/icons/unplug';
  import Wallet from '@lucide/svelte/icons/wallet';
  import { onMount } from 'svelte';
  import { fromAction } from 'svelte/attachments';
  import { enhance } from '$app/forms';
  import type { SubmitFunction } from '@sveltejs/kit';
  import type { ActionData, PageData } from './$types';
  import type { QuotaWindow } from '../lib/quota';

  let { data, form }: { data: PageData; form: ActionData } = $props();
  let accounts = $derived(data.accounts);
  let active = $state<string | null>(null);
  let now = $state(Date.now());
  let confirmation = $state<{ action: 'logout' } | { action: 'disconnect'; id: string; label: string } | null>(null);
  let confirmationOpen = $state(false);
  let confirmationForm = $state<HTMLFormElement>();

  onMount(() => { applyTheme(storedTheme()); });

  const submit: SubmitFunction<Record<string, unknown> | undefined, Record<string, unknown> | undefined> = ({ formData, cancel }) => {
    if (active) { cancel(); return; }
    const action = formData.get('action');
    active = action ? formData.get('account') + ':' + action : 'login';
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

  function date(timestamp: number | null) {
    return timestamp ? dateFormatter.format(timestamp) : 'Belum tersedia';
  }

  function dateTime(timestamp: number) {
    return date(timestamp) + ' · ' + timeFormatter.format(timestamp) + ' WIB';
  }

  function remaining(timestamp: number) {
    const minutes = Math.max(0, Math.ceil((timestamp - now) / 60_000));
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor(minutes % 1440 / 60);
    return (days ? days + ' hari ' : '') + (hours ? hours + ' jam ' : '') + minutes % 60 + ' mnt';
  }
</script>


<svelte:head>
  <title>Quotrack · Kuota Codex</title>
  <meta name="description" content="Pantau penggunaan dan waktu reset kuota Codex." />
</svelte:head>

{#snippet quota(label: string, window: QuotaWindow | null | undefined)}
  <div class="grid gap-2">
    <div class="flex items-baseline justify-between gap-2">
      <h3 class="font-heading text-sm font-semibold">{label}</h3>
      {#if window}
        <span class="font-mono text-sm font-medium text-brand">{Number((100 - window.used).toFixed(1))}% tersisa</span>
      {:else}
        <span class="text-sm text-text-muted">Belum tersedia</span>
      {/if}
    </div>
    {#if window}
      <Progress value={100 - window.used} label={'Sisa kuota ' + label} class="[&>div:first-child]:sr-only" />
    {:else}
      <div class="h-2 bg-bg-inset" aria-hidden="true"></div>
    {/if}
    {#if window?.resetAt}
      <p class="text-xs text-text-muted">
        Reset <time datetime={new Date(window.resetAt).toISOString()}>{dateTime(window.resetAt)}</time>
        <span class="block">{window.resetAt > now ? 'Dalam ' + remaining(window.resetAt) : 'Waktu reset telah lewat'}</span>
      </p>
    {:else}
      <p class="text-xs text-text-muted">Waktu reset belum tersedia</p>
    {/if}
  </div>
{/snippet}

{#if accounts}
<header class="border-b border-hairline bg-bg-alt">
  <div class="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
    <a href="/" class="inline-flex items-center gap-3 font-heading text-lg font-semibold">
      <span class="grid size-9 place-items-center bg-brand text-text-inverse">
        <Activity size={19} aria-hidden="true" />
      </span>
      Quotrack
    </a>

    <div class="flex items-center gap-2">
      <ThemeToggle />
      <Button
        type="button" variant="ghost" tone="neutral" size="sm" aria-label="Keluar dari dashboard"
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
<main class="grid min-h-dvh place-items-center bg-bg-alt px-4 py-8 sm:px-6">
  <Card padded={false} class="w-full max-w-md">
    <div class="p-6 sm:p-10">
      <div class="mb-8 grid justify-items-center gap-4 text-center">
        <span class="grid size-12 place-items-center bg-brand text-text-inverse">
          <Activity size={24} aria-hidden="true" />
        </span>
        <h1 class="text-2xl leading-tight sm:text-3xl">
          {data.configured ? 'Masuk ke Quotrack' : 'Konfigurasi Worker'}
        </h1>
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
<main class="mx-auto max-w-6xl px-4 pt-8 pb-12 sm:px-6 sm:pt-12">
  <div class="mb-6 flex flex-wrap items-end justify-between gap-4">
    <div class="space-y-2">
      <h1 class="text-4xl leading-tight sm:text-5xl">Kuota Codex</h1>
      <p class="text-sm text-text-muted">{accounts.length} akun terhubung</p>
    </div>
  </div>

  {#if form?.error}<Alert class="mb-6" tone="danger">{form.error}</Alert>{/if}

  {#if data.oauthReady}
    <details class="group mb-6 border border-hairline bg-bg-alt" open={accounts.length === 0}>
      <summary class="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 font-medium text-brand">
        <Plus size={18} aria-hidden="true" />
        Tambah akun Codex
        <ChevronDown size={16} aria-hidden="true" class="ml-auto motion-safe:transition-transform group-open:rotate-180" />
      </summary>
      <form class="grid gap-4 border-t border-hairline p-4 sm:flex sm:items-end" method="POST" action="?/connect">
        <Field class="w-full sm:max-w-xs" for="account-label" label="Nama akun">
          <Input id="account-label" name="label" maxlength={80} placeholder="Contoh: Akun kerja" required />
        </Field>
        <Button type="submit">
          {#snippet icon()}<Link2 />{/snippet}
          Hubungkan Codex
        </Button>
      </form>
      {#if data.requiresHelper}
        <p class="px-4 pb-4 text-sm text-text-muted">Pastikan helper login Quotrack berjalan di komputer ini.</p>
      {/if}
    </details>
  {:else}
    <Alert class="mb-6" tone="warning">Callback browser Codex belum dikonfigurasi pada Worker ini.</Alert>
  {/if}

  {#if accounts.length === 0}
    <EmptyState title="Belum ada akun Codex" description="Hubungkan akun untuk melihat kuotanya.">
      {#snippet icon()}<Activity />{/snippet}
    </EmptyState>
  {:else}
    <ul class="grid gap-4 md:grid-cols-2" aria-label="Akun Codex">
      {#each accounts as dashboard (dashboard.id)}
        <li class="min-w-0">
          <Card class="h-full">
            {#snippet header()}
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="flex min-w-0 flex-1 items-start gap-3">
                  <Avatar name={dashboard.label} size="lg" class="shrink-0" aria-hidden="true" />
                  <div class="min-w-0 space-y-1">
                    <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <h2 class="text-xl wrap-anywhere">{dashboard.label}</h2>
                      {#if dashboard.snapshot?.plan}<Badge tone="neutral">{dashboard.snapshot.plan}</Badge>{/if}
                    </div>
                    <p class="text-xs text-text-muted">
                      {dashboard.snapshot?.checkedAt ? 'Diperbarui ' + dateTime(dashboard.snapshot.checkedAt) : 'Belum ada pembacaan kuota'}
                    </p>
                  </div>
                </div>
                <form method="POST" action="?/tracker" {@attach fromAction(enhance, () => submit)}>
                  <input type="hidden" name="account" value={dashboard.id} />
                  <Button type="submit" name="action" value="refresh" variant="outline" size="sm" loading={active === dashboard.id + ':refresh'} disabled={!!active}>
                    {#snippet icon()}<RefreshCw />{/snippet}
                    Perbarui kuota
                  </Button>
                </form>
              </div>
            {/snippet}

            {#if dashboard.notice}<Alert class="mb-4" tone="info" role="status">{dashboard.notice}</Alert>{/if}

            <div class="grid gap-4 border border-hairline bg-bg-alt p-4">
              {@render quota('5 jam', dashboard.snapshot?.session)}
              <div class="border-t border-hairline pt-4">
                {@render quota('1 pekan', dashboard.snapshot?.weekly)}
              </div>
            </div>

            <section class="mt-5 space-y-3 border-t border-hairline pt-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h3 class="flex items-center gap-2 font-heading text-sm font-semibold">
                  <Wallet size={16} aria-hidden="true" /> Bank reset
                </h3>
                <span class="text-sm text-text-secondary">
                  <span class="font-mono font-medium">{dashboard.bank?.balance ?? '—'}</span> kredit tersedia
                </span>
              </div>
              {#if dashboard.bank?.credits.length}
                <ul class="divide-y divide-hairline border-y border-hairline text-sm">
                  {#each dashboard.bank.credits as credit}
                    <li class="grid gap-1 py-2">
                      <span class="font-medium">{credit.status}</span>
                      {#if credit.grantedAt}
                        <span class="text-xs text-text-muted">
                          Diterima <time datetime={new Date(credit.grantedAt).toISOString()}>{date(credit.grantedAt)}</time>
                        </span>
                      {/if}
                      <span class="text-xs text-text-muted">
                        Kedaluwarsa
                        {#if credit.expiresAt}
                          <time datetime={new Date(credit.expiresAt).toISOString()}>{date(credit.expiresAt)}</time>
                        {:else}
                          {date(null)}
                        {/if}
                      </span>
                    </li>
                  {/each}
                </ul>
              {:else}
                <p class="text-xs text-text-muted">
                  {dashboard.bank?.detailsAvailable ? 'Belum ada kredit reset.' : 'Rincian kredit belum tersedia.'}
                </p>
              {/if}

              {#if (dashboard.bank?.balance ?? 0) > 0}
                <details class="group">
                  <summary class="flex min-h-9 cursor-pointer list-none items-center gap-2 text-sm font-medium text-brand">
                    Gunakan kredit reset
                    <ChevronDown size={16} aria-hidden="true" class="motion-safe:transition-transform group-open:rotate-180" />
                  </summary>
                  <form class="mt-2 grid justify-items-start gap-3" method="POST" action="?/tracker" {@attach fromAction(enhance, () => submit)}>
                    <input type="hidden" name="account" value={dashboard.id} />
                    <input type="hidden" name="id" value={data.redeemId} />
                    <Checkbox name="confirm" value="yes" required label="Saya setuju memakai satu kredit untuk mereset kuota." />
                    <Button type="submit" name="action" value="redeem" size="sm" loading={active === dashboard.id + ':redeem'} disabled={!!active}>
                      Konfirmasi penggunaan kredit
                    </Button>
                  </form>
                </details>
              {/if}
            </section>

            {#snippet footer()}
              <div class="flex flex-wrap items-center justify-between gap-3">
                <Button
                  type="button" variant="solid" tone="danger" size="sm"
                  loading={active === dashboard.id + ':disconnect'} disabled={!!active}
                  onclick={() => {
                    confirmation = { action: 'disconnect', id: dashboard.id, label: dashboard.label };
                    confirmationOpen = true;
                  }}
                >
                  {#snippet icon()}<Unplug />{/snippet}
                  Putuskan sambungan Codex
                </Button>
                <form method="POST" action="?/tracker" {@attach fromAction(enhance, () => submit)}>
                  <input type="hidden" name="account" value={dashboard.id} />
                  <!-- Reflect the server-confirmed setting after submission. -->
                  <Switch
                    type="submit" name="action" value={dashboard.enabled ? 'disable' : 'enable'}
                    bind:checked={() => dashboard.enabled, () => {}}
                    label="Auto-ping" size="sm" disabled={!!active}
                  />
                </form>
              </div>
            {/snippet}
          </Card>
        </li>
      {/each}
    </ul>
  {/if}
</main>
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
    title={confirmation.action === 'logout' ? 'Keluar dari Quotrack?' : 'Putuskan sambungan Codex?'}
    description={confirmation.action === 'logout'
      ? 'Anda perlu memasukkan kunci akses untuk membuka dashboard kembali.'
      : `Sambungan dan data kuota untuk akun ${confirmation.label} akan dihapus.`}
    tone={confirmation.action === 'logout' ? 'neutral' : 'danger'}
    confirmLabel={confirmation.action === 'logout' ? 'Keluar' : 'Putuskan sambungan'}
    cancelLabel="Batal"
    onconfirm={() => confirmationForm?.requestSubmit()}
  />
{/if}
