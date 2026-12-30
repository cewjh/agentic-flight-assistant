# NOW: şu anki durum

- **Son güncelleme:** 2026-12-31
- **Aşama:** Kod bitti, site ilk kez canlıya alındı. Canlı doğrulama ve kapanış kaldı.
- **Plan:** [`flight-assistant-mvp.md`](./plans/active/flight-assistant-mvp.md), açık maddeler 14, 17 ve 18.

## Durum

- `main` lokalde `origin/main`'in ilerisinde, **push edilmedi**. Push otomatik olarak canlıya deploy eder ve eval'i başlatır.
- Son doğrulanan sürüm `eafc543`: `pnpm verify` 317 test, E2E 12/12, iki reviewer `PASS`. Canlıdaki sürüm de bu.
- Sonraki küçük düzeltme (Turnstile kutusu beklerken ziyaretçiye söyleyen metin) canlıda değil. Kendi E2E testi geçti; tam `verify`, tam E2E ve review yapılmadı.
- Canlı ana senaryo denenmedi: Turnstile gerçek kişi onayı istedi, kutuyu bir insan işaretlemeli.
- Canlı uçuş panosu boş. Uçuşlar ilk ziyaretçi oturumuyla veya her gece 00:10'daki işle oluşur.

## Sırada

1. `pnpm verify` ve `pnpm test:e2e`, ardından `main`'i push et; CI, deploy ve eval sonucuna bak.
2. Repo sahibi canlı sitede sohbeti açıp kutuyu işaretler. Sonra ana senaryo bir kez çalıştırılır: rötar sorusu, iptal, onay, "Biletlerim".
3. Bütçe sayacının siteden gelen istekte arttığını, agent izinin göründüğünü kontrol et; sayfa ve agent CPU süresini ölç (Free sınırı sayfa isteğinde 10 ms). Sonuçları plana yaz.
4. Planı arşivle, bu dosyayı güncelle.

## Kesin kararlar

- Tek agent, AI SDK 7 + Cloudflare Agents SDK, `gemini-3.5-flash-lite`, düşünme seviyesi `medium` (45/45; `low` 43/45).
- Yazma işlemleri kullanıcı onayı ve sunucudaki bekleyen işlem kaydıyla yapılır.
- D1 + Drizzle, AI Search, GitHub Actions, `cf` CLI. Langfuse yalnızca eval için.
- Ücretli plana geçiş onaylanmadı.

## Açık sorular (repo sahibine)

- Havayolunun iptal ettiği uçuşta tarih değişikliği hâlâ Basic'te 300 TL alıyor ve 2 saat sınırına takılıyor. Öneri: ücretsiz olsun.
- Günlük model bütçesi 1 dolar seçildi (öneri). Uygun mu?
- Canlı adres Cloudflare hesabının alt alan adını, yani kullanıcı adını içeriyor. Bu kalsın mı?
- `kb/` içindeki uydurma kurallar (bagaj, check-in, hamilelik, çocuk, evcil hayvan) gözden geçirilmeli.
- Teslim tarihi ve okul şartları sonraya bırakıldı.
