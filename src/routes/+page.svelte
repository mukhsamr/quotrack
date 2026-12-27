<script lang="ts">
  import { fromAction } from 'svelte/attachments';
  import { enhance } from '$app/forms';
  import type { SubmitFunction } from '@sveltejs/kit';
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();
  let dashboard = $derived(data.dashboard);
  let active = $state<string | null>(null);
  let now = $state(Date.now());

  const submit: SubmitFunction<Record<string, unknown> | undefined, Record<string, unknown> | undefined> = ({ formData, cancel }) => {
    if (active) { cancel(); return; }
    active = String(formData.get('action') ?? 'login');
    return async ({ update }) => {
      try { await update(); } finally { active = null; }
    };
  };

  $effect(() => {
    const timer = setInterval(() => { now = Date.now(); }, 1000);
    return () => clearInterval(timer);
  });

  const formatter = new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta'
  });

  function date(timestamp: number | null) {
    return timestamp ? formatter.format(timestamp) + ' WIB' : 'Belum tersedia';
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

<main>
  <header>
    <a class="brand" href="/" aria-label="Quotrack"><span class="mark" aria-hidden="true">Q</span> Quotrack</a>
    {#if dashboard}
      <form method="POST" action="?/logout"><button class="quiet">Keluar dari dashboard</button></form>
    {/if}
  </header>

  {#if form?.error}<p class="notice" role="alert">{form.error}</p>{/if}
  {#if dashboard?.notice}<p class="notice" role="status">{dashboard.notice}</p>{/if}

  {#if !data.configured}
    <section class="panel entrance">
      <h1>Konfigurasi Worker</h1>
      <p>Isi secret DASHBOARD_SECRET dan TOKEN_KEY untuk membuka dashboard.</p>
    </section>
  {:else if !dashboard}
    <section class="panel entrance">
      <h1>Masuk ke Quotrack</h1>
      <form method="POST" action="?/login" {@attach fromAction(enhance, () => submit)}>
        <label for="secret">Kunci akses dashboard</label>
        <input id="secret" name="secret" type="password" autocomplete="current-password" required />
        <button class="primary" disabled={!!active}>{active ? 'Memeriksa…' : 'Masuk'}</button>
      </form>
    </section>
  {:else if !dashboard.connected}
    <section class="panel entrance">
      <h1>Hubungkan Codex</h1>
      <p>Masuk ke OpenAI dan pilih Lanjutkan dengan Google untuk menghubungkan akun ChatGPT Anda.</p>
      {#if data.oauthReady}
        {#if data.requiresHelper}<p class="muted">Pastikan helper login Quotrack berjalan di komputer ini.</p>{/if}
        <form method="POST" action="?/connect">
          <button class="primary">Masuk dengan Codex</button>
        </form>
      {:else if data.loopback}
        <a class="button primary" href={data.loopback}>Buka Quotrack untuk login Codex</a>
      {:else}
        <p class="muted">Callback browser Codex belum dikonfigurasi pada Worker ini.</p>
      {/if}
    </section>
  {:else}
    <div class="heading">
      <div>
        <div class="status"><span></span> Codex terhubung{dashboard.snapshot?.plan ? ' · ' + dashboard.snapshot.plan : ''}</div>
        <h1>Kuota Codex</h1>
        <p class="muted">Terakhir diperbarui {date(dashboard.snapshot?.checkedAt ?? null)}</p>
      </div>
      <form method="POST" action="?/tracker" {@attach fromAction(enhance, () => submit)}>
        <button name="action" value="refresh" disabled={!!active}>{active === 'refresh' ? 'Memperbarui…' : 'Perbarui kuota'}</button>
      </form>
    </div>

    {#if dashboard.snapshot?.windows.length}
      <div class="grid">
        {#each dashboard.snapshot.windows as window}
          <section class="panel quota">
            <h2>{window.name}</h2>
            <div class="amount">{Number((100 - window.used).toFixed(1))}<span>% tersisa</span></div>
            <meter min="0" max="100" value={100 - window.used} aria-label={'Sisa ' + window.name}></meter>
            <p class="muted">Reset {date(window.resetAt)}</p>
            {#if window.resetAt}<p>{window.resetAt > now ? 'Dalam ' + remaining(window.resetAt) : 'Waktu reset telah lewat'}</p>{/if}
          </section>
        {/each}
      </div>
    {:else}
      <p class="notice">Data kuota belum tersedia. Gunakan tombol Perbarui kuota untuk memeriksa lagi.</p>
    {/if}

    <div class="grid lower">
      <section class="panel">
        <h2>Bank reset</h2>
        <div class="amount">{dashboard.bank?.balance ?? '—'}<span>kredit tersedia</span></div>
        {#if dashboard.bank?.credits.length}
          <ul>
            {#each dashboard.bank.credits as credit}
              <li>{credit.status} · kedaluwarsa {date(credit.expiresAt)}</li>
            {/each}
          </ul>
        {:else if !dashboard.bank?.detailsAvailable}
          <p class="muted">Rincian kredit belum tersedia.</p>
        {/if}
        {#if (dashboard.bank?.balance ?? 0) > 0}
          <details>
            <summary>Gunakan kredit reset</summary>
            <form method="POST" action="?/tracker" {@attach fromAction(enhance, () => submit)}>
              <input type="hidden" name="id" value={data.redeemId} />
              <label class="confirm"><input type="checkbox" name="confirm" value="yes" required /> Saya setuju memakai satu kredit untuk mereset kuota.</label>
              <button name="action" value="redeem" disabled={!!active}>Konfirmasi penggunaan kredit</button>
            </form>
          </details>
        {/if}
      </section>
      <section class="panel">
        <div class="panel-title"><h2>Auto-ping</h2><span class={["pill", { on: dashboard.enabled }]}>{dashboard.enabled ? 'Aktif' : 'Nonaktif'}</span></div>
        <p>Kirim satu permintaan singkat setelah reset sesi 5 jam untuk memulai sesi berikutnya. Permintaan ini memakai kuota Codex.</p>
        {#if dashboard.enabled}
          <p class="muted">{dashboard.nextPing ? 'Pemeriksaan berikutnya ' + date(dashboard.nextPing) : 'Menunggu jadwal'}</p>
        {/if}
        {#if dashboard.lastPing}<p class="muted">{dashboard.lastPing.message} {date(dashboard.lastPing.time)}</p>{/if}
        <form method="POST" action="?/tracker" {@attach fromAction(enhance, () => submit)}>
          <button name="action" value={dashboard.enabled ? 'disable' : 'enable'} disabled={!!active}>
            {dashboard.enabled ? 'Matikan auto-ping' : 'Aktifkan auto-ping'}
          </button>
          {#if dashboard.enabled}
            <button name="action" value="test-ping" disabled={!!active}>Uji auto-ping sekarang</button>
          {/if}
        </form>
      </section>
    </div>

    <footer>
      <form method="POST" action="?/tracker" {@attach fromAction(enhance, () => submit)}>
        <button name="action" value="disconnect" class="quiet" disabled={!!active}>Putuskan sambungan Codex</button>
      </form>
    </footer>
  {/if}
</main>

<style>
  :global(*) { box-sizing: border-box; }
  :global(body) { margin: 0; color: #e8edea; background: #101614; font: 16px/1.55 system-ui, sans-serif; color-scheme: dark; }
  main { max-width: 1040px; margin: auto; padding: 0 28px 36px; }
  header, .heading, .panel-title { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
  header { padding: 23px 0; border-bottom: 1px solid #35413b; margin-bottom: 36px; }
  .brand { display: inline-flex; align-items: center; gap: 10px; color: inherit; text-decoration: none; font-weight: 700; }
  .mark { background: #a6e5b4; color: #172a1c; border-radius: 9px; width: 32px; display: grid; place-items: center; aspect-ratio: 1; }
  h1, h2, p { margin: 0; }
  h1 { font-size: clamp(2.2rem, 7vw, 3.7rem); letter-spacing: -.055em; line-height: 1.04; margin: 7px 0 14px; }
  h2 { font-size: 1.15rem; }
  p + p, form, details, ul { margin-top: 13px; }
  header form, .heading form { margin: 0; }
  .muted { color: #abbab1; font-size: .9rem; }
  .status { color: #a6e5b4; font-size: .9rem; display: flex; align-items: center; gap: 8px; }
  .status span { width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 310px), 1fr)); gap: 16px; margin: 23px 0; }
  .panel { border: 1px solid #35413b; background: #19221e; border-radius: 16px; padding: 22px; }
  .entrance { max-width: 560px; margin: 80px auto 0; padding: clamp(22px, 5vw, 40px); }
  .entrance h1 { font-size: clamp(2rem, 7vw, 3rem); }
  .notice { background: #283626; border: 1px solid #465c44; padding: 12px 16px; border-radius: 10px; margin: 18px 0; }
  .amount { font-size: 2.7rem; font-weight: 650; letter-spacing: -.05em; color: #b8f0c3; }
  .amount span { font-size: .93rem; color: #abbab1; letter-spacing: 0; margin-left: 8px; font-weight: 500; }
  meter { display: block; width: 100%; height: 14px; margin: 4px 0 12px; accent-color: #a6e5b4; }
  meter::-webkit-meter-bar { background: #303e35; border: 0; }
  meter::-webkit-meter-optimum-value { background: #a6e5b4; }
  .panel-title { margin-bottom: 9px; }
  .pill { font-size: .8rem; background: #2b372f; border-radius: 30px; padding: 3px 10px; }
  .pill.on { background: #2c4935; color: #c9f1d1; }
  label { display: block; }
  input[type='password'] { background: #111915; border: 1px solid #526459; border-radius: 8px; padding: 10px; width: 100%; margin: 5px 0 12px; font: inherit; }
  .button { display: inline-block; margin: 12px 6px 0 0; text-decoration: none; }
  button, .button { border: 1px solid #506256; border-radius: 8px; padding: 9px 13px; background: #26352c; color: inherit; font: inherit; cursor: pointer; }
  button:hover, .button:hover { filter: brightness(1.16); }
  button:disabled { opacity: .55; cursor: wait; }
  .primary { background: #a6e5b4; border-color: #a6e5b4; color: #16251b; font-weight: 650; }
  .quiet { border: 0; background: transparent; padding-inline: 0; color: #abbab1; }
  summary { cursor: pointer; }
  .confirm { margin-bottom: 10px; }
  footer { border-top: 1px solid #35413b; }
  @media (max-width: 520px) { main { padding-inline: 16px; } .entrance { margin-top: 38px; } }
</style>
