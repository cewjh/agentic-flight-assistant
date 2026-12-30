# Yelkovan Hava Yolları

Kurgusal bir havayolunun demo sitesi ve bilet işlemlerini yapan sohbet asistanı. Asistan uçuş arar, bilet alır, iptal eder ve değiştirir; her değişiklikten önce kullanıcıdan onay ister. Gerçek uçuş, ödeme veya yolcu verisi yoktur.

- [Mimari ve kararların nedenleri](./docs/ARCHITECTURE.md)
- [Tasarım kuralları](./DESIGN.md)

## Lokalde çalıştırma

Node 22.22 veya üstü ve pnpm gerekir.

```sh
pnpm install
pnpm dev:fake
```

Site <http://localhost:5174> adresinde açılır. `dev:fake` hesap ve anahtar istemez: asistan hazır senaryolu bir modelle konuşur, bilgi tabanı araması kapalıdır.

Gerçek modelle çalıştırmak için proje kökünde iki dosya gerekir; ikisi de git'e girmez.

| Dosya       | Değerler                                                                                      |
| ----------- | --------------------------------------------------------------------------------------------- |
| `.dev.vars` | `GEMINI_API_KEY`, `TURNSTILE_SECRET_KEY`, `SESSION_SECRET` (en az 32 karakter), `ADMIN_PASSWORD` |
| `.env`      | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (bilgi tabanı araması için)                   |

`TURNSTILE_SECRET_KEY` için `.dev.vars.fake.example` içindeki test anahtarı yeterlidir. Eval için `.dev.vars` dosyasına `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` ve `LANGFUSE_BASE_URL` da eklenir.

```sh
pnpm db:migrate:local
pnpm dev
```

## Komutlar

| Komut              | Ne yapar                                                    |
| ------------------ | ----------------------------------------------------------- |
| `pnpm verify`      | Lint, tip kontrolü, testler ve build                        |
| `pnpm test:e2e`    | Tarayıcı testleri (önce `pnpm exec playwright install chromium`) |
| `pnpm eval`        | Gerçek modelle 15 senaryo                                   |
| `pnpm kb:sync kb`  | `kb/` dokümanlarını canlı bilgi tabanına yükler             |

Admin paneli `/admin` adresindedir.
