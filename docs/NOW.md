# NOW: şu anki durum

- **Son güncelleme:** 2026-12-30
- **Aşama:** MVP yazılıyor. Biten commit'ler aktif planın 6. bölümünde işaretlidir.

## Sırada

1. [`docs/plans/active/flight-assistant-mvp.md`](./plans/active/flight-assistant-mvp.md): işaretlenmemiş ilk commit'ten devam et.

## Kesin kararlar

- Tek agent, AI SDK 7 + Cloudflare Agents SDK, Gemini.
- Yazma işlemleri kullanıcı onayı ve sunucudaki bekleyen işlem kaydıyla yapılır.
- D1 + Drizzle, AI Search, GitHub Actions, `cf` CLI. Langfuse yalnızca eval için.
- Ücretli plana geçiş onaylanmadı.

## Açık sorular

- `.env` içindeki `CLOUDFLARE_API_TOKEN` boş. Bilgi tabanı adımı (commit 8) ve otomatik deploy (commit 17) için gerekli.
- Teslim tarihi ve okul şartları sonraya bırakıldı.
