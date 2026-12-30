# Plan: Agentic uçuş asistanı (MVP)

- **Yazıldı:** 2026-12-30
- **Durum:** Uygulama 2026-12-30'da başladı. Biten commit'ler bölüm 6'da işaretlidir.
- **Okuma kuralı:** Bu dosya tek başına yeterlidir. `(öneri)` işaretli değerler onaylı karar değil, değiştirilebilir varsayılandır.

## 1. Amaç ve kapsam dışı

**Amaç:** Tek kurgusal havayolunun, merkezi olan tek kurgusal havalimanına ait tanıtım sitesi. Sağ altta, tool kullanan LLM-first bir sohbet asistanı var. Bütün uçuş işlemleri sohbetten yapılır; site vitrindir.

**Ana demo senaryosu:** Kullanıcı "Yarınki uçuşum rötar yapmış, iade alabilir miyim?" yazar. Agent bileti bulur, durumu kontrol eder, iade kuralını bilgi tabanında arar, iptal tool'unu çağırır. Onay kartında iade tutarı görünür. Kullanıcı onaylayınca bilet iptal olur ve "Biletlerim" sayfası güncellenir. Bu sıra kodda yazmaz, LLM seçer.

**Yapılmayacaklar:**

- Gerçek ödeme, gerçek uçuş verisi, aktarmalı uçuş, sesli asistan
- Üyelik/login, personel paneli, e-posta veya SMS gönderimi
- Check-in, koltuk seçimi, bagaj ekleme (ikinci faz)
- Siteden form ile bilet alma
- Alt agent'lar, niyet sınıflandırıcı, önceden yazılmış konuşma akışı

## 2. Ortam ve kesinleşmiş kararlar

**Ortam:** Windows 11, Node 22.24, pnpm 12, Git 2.55. CI `ubuntu-latest`. React Router 8 en az Node 22.22 ister.

| Konu         | Karar                                                 | Neden                                                     |
| ------------ | ----------------------------------------------------- | --------------------------------------------------------- |
| Dil          | TypeScript, tek paket, tek Worker                     | Site, API ve agent aynı tipleri paylaşır                  |
| Agent        | AI SDK 7 + Cloudflare Agents SDK (`AIChatAgent`)      | Tool döngüsü birinden, kalıcı sohbet ve akış diğerinden   |
| Agent sayısı | Tek agent                                             | 7 işlem tool'u için orchestrator gecikme ve maliyet ekler |
| Model        | `gemini-3.5-flash-lite` (öneri), test ve canlıda aynı | Ucuz; testte görülen davranış canlıda da geçerli olur     |
| İlişkisel DB | Cloudflare D1 + Drizzle                               | Tipli şema ve migration; oturum, bilet, onay kaydı burada |
| Bilgi tabanı | Cloudflare AI Search, `@cf/baai/bge-m3`               | Yükleme, parçalama ve indeksleme hazır gelir              |
| Site         | React Router 8 (SSR), Tailwind 4, AI Elements         | Cloudflare Vite eklentisiyle çalışır                      |
| GenUI        | Tipli React kartları + tek ekranda json-render        | Onay kartını asla LLM üretmez                             |
| HITL         | SDK onayı + sunucuda bekleyen işlem kaydı             | Onaydan sonra kod aynı kaydı tekrar kontrol eder          |
| Oturum       | Otomatik misafir oturumu, HttpOnly cookie             | Veriler ayrılır, login gerekmez                           |
| Admin        | Tek şifre, imzalı cookie                              | Jüriyle paylaşması kolay                                  |
| İzleme       | Cloudflare Logs, Traces ve Agent tracing              | Ek servis yok                                             |
| Eval         | Vitest puanlar, Langfuse sonuçları saklar             | Yalnızca eval'de kullanılır, canlı Worker'a girmez        |
| CI/CD        | GitHub Actions                                        | PR'da kontrol, `main`'de migration ve deploy              |
| CLI          | `cf`; Commit 1'de sorun çıkarsa Wrangler              | Cloudflare'in yeni projeler için önerisi                  |
| Plan         | Workers Free ile başla                                | LLM ve DB beklemek CPU sayılmaz; ilk deploy'da ölçülür    |

**2026-12-30'da npm'de görülen sürümler (pinlenecek):** `ai` 7.1.22, `@ai-sdk/react` 4.0.218, `@ai-sdk/google` 4.0.149, `agents` 0.38.1, `@cloudflare/ai-chat` 0.13.0, `cf` 1.4.0, `wrangler` 4.177.0, `@cloudflare/vite-plugin` 2.2.3, `@cloudflare/vitest-plugin` 1.13.2, `react-router` ve `@react-router/dev` 8.5.5, `react` 19.3.1, `vite` 8.4.6, `vitest` 5.1.2, `drizzle-orm` 0.45.4, `drizzle-kit` 0.31.11, `zod` 4.6.7, `@json-render/core` ve `@json-render/react` 0.24.0, `tailwindcss` 4.3.5, `@biomejs/biome` 2.6.12, `@playwright/test` 1.66.1, `typescript` 7.1.2, `@langfuse/client`, `@langfuse/otel` ve `@langfuse/tracing` 6.3.0.

`agents`, `@cloudflare/ai-chat` ve `@json-render/*` 1.0 öncesi: `^` kullanma, tam sürüm yaz.

## 3. Elenenler (yeniden önerme)

- **LangGraph / Python backend:** İkinci dil ve ikinci deploy ister.
- **Tek DB'de vektör araması:** İlişkisel ve vektör tarafın ayrı olması istendi.
- **Vectorize'ı elle kurmak:** AI Search aynı indeksi yönetiyor. AI Search Türkçe aramada yetersiz kalırsa yeniden bakılır.
- **A2UI:** Tek React istemcisi için gereksiz katman.
- **Onayı sohbete "evet" yazarak almak:** Belirsiz ve prompt injection'a açık.
- **İade tutarını LLM'e hesaplatmak:** Tutar her seferinde değişebilir, test edilemez.
- **DeepEval / Promptfoo:** Python veya ek araç getirir; Vitest + Langfuse yetiyor.
- **40 senaryoluk eval:** Free Gemini kotasını zorluyor; 15 senaryo.
- **Cloudflare Access ile admin girişi:** Jüriyle paylaşmak zor.
- **Langfuse MCP:** Eval'i çalıştırmaz, yalnızca sonuç okur ve yazar. Sonuç okumak için `@langfuse/cli` aynı anahtarlarla yeter. Sonuçları sık sık sohbetten incelemek gerekirse eklenir.
- **LLM ile puanlama:** İlk fazda yok, kota yer. Kodla ölçülemeyen bir kriter çıkarsa eklenir.

## 4. Dosya kapsamı

**Oluşturulacak:**

```text
cloudflare.config.ts  vite.config.ts  react-router.config.ts  vitest.config.ts
playwright.config.ts  drizzle.config.ts  biome.json  tsconfig.json  package.json
.gitignore  .gitattributes  .githooks/  .github/workflows/
AGENTS.md  CLAUDE.md  DESIGN.md  README.md
docs/NOW.md  docs/ARCHITECTURE.md  docs/plans/
.agents/skills/  .claude/skills/
workers/app.ts            Worker girişi: oturum, /agents/* yönlendirme, SSR, cron
server/db/                schema.ts, client.ts
migrations/               Drizzle'ın ürettiği SQL
server/domain/            policy, refund, flights, bookings, pending-actions
server/session/           guest, admin, turnstile, quota
server/agent/             flight-agent, prompt, model, tools/
server/kb/                search, documents
kb/                       Kurgusal havayolu ve havalimanı dokümanları (.md)
app/routes/               home, flights, bookings, admin/*, api/*
app/components/           site/, chat/, genui/, admin/
scripts/                  kurulum, seed, secret yükleme
tests/unit/  tests/integration/  tests/e2e/  evals/
```

**Repoya asla girmeyecek:** `.dev.vars`, `.prod.vars`, `.env`, `.wrangler/`, `.cloudflare/`, build ve test çıktıları.

## 5. Sözleşmeler

### 5.1 Tool'lar

Tool şemalarında `sessionId` veya kullanıcı kimliği **yoktur**. Kimlik agent'ın adından (`this.name`) gelir.

| Tool                  | Girdi                                          | Tür              |
| --------------------- | ---------------------------------------------- | ---------------- |
| `search_flights`      | `origin`, `destination`, `date`, `passengers?` | okuma            |
| `get_flight_status`   | `flightNumber`, `date`                         | okuma            |
| `list_my_bookings`    | `includePast?`                                 | okuma            |
| `search_knowledge`    | `query`                                        | okuma            |
| `book_flight`         | `flightId`, `fareType`, `passengerName`        | onaylı yazma     |
| `cancel_booking`      | `bookingCode`                                  | onaylı yazma     |
| `change_booking_date` | `bookingCode`, `newFlightId`                   | onaylı yazma     |
| `show_comparison`     | json-render spec'i                             | yalnızca görüntü |

`show_comparison` işlem yapmaz. Spec yalnızca uçuş ID'si taşır; fiyat ve saat DB'den doldurulur, böylece LLM sayı uyduramaz.

**Tool sonucu:** `{ ok: true, data } | { ok: false, code, message, retryable, nextStep? }`. Tool beklenen hatada exception fırlatmaz.

**Döngü:** En fazla 10 adım. Thinking seviyesi `medium` ile başlar; Google, tool çağıran agent'larda `minimal` yerine bunu öneriyor.

### 5.2 Tablolar (D1)

- `sessions`: id, token_hash, message_count, count_date, created_at, last_seen_at
- `flight_schedules`: flight_number, origin, destination, departure_time, duration_min, weekdays, base_price, capacity, demo_delay_min
- `flights`: id, flight_number, departs_at, arrives_at, status, delay_min, price_basic, price_flex, seats_left `CHECK (seats_left >= 0)`; `UNIQUE(flight_number, departs_at)`
- `bookings`: id, code `UNIQUE`, session_id, flight_id, passenger_name, fare_type, price_paid, status, holds_seat, version
- `pending_actions`: id, tool_call_id `UNIQUE`, session_id, kind, args_json, booking_id?, booking_version?, flight_id?, amount, status, expires_at
- `action_receipts`: pending_action_id `PRIMARY KEY`, booking_id, booking_version, created_at; `UNIQUE(booking_id, booking_version)`
- `tool_events`: session_id, tool, ok, code?, duration_ms, created_at (admin paneli için; argüman ve kişisel veri tutmaz)
- `app_settings`: key, value (model, ek prompt, günlük limit)
- `admin_login_attempts`: ip_hash, attempted_at

Para tam sayı ve kuruş cinsindendir. Zaman UTC saklanır, `Europe/Istanbul` ile gösterilir.

### 5.3 Onay akışı (HITL)

1. LLM yazma tool'unu çağırır.
2. Onay callback'i `preparePendingAction()` çalıştırır: sahiplik ve uygunluğu kontrol eder, tutarı hesaplar, `pending_actions` satırını yazar. Aynı `tool_call_id` ikinci satır açmaz. Hazırlık başarısızsa onay istenmez, tool hata sonucunu döner.
3. Kart, satırı `GET /api/pending-actions/:toolCallId` ile sunucudan okur. LLM'in yazdığı metin karta girmez.
4. Kullanıcı **Onayla** veya **Vazgeç** butonuna basar.
5. `execute`, `commitPendingAction()` çağırır: aynı oturum, süresi dolmamış, daha önce kullanılmamış, fiyat, koltuk ve bilet sürümü değişmemiş.
6. Yazma tek bir D1 `batch()` içinde yapılır: önce `action_receipts` INSERT, sonra bilet, koltuk ve pending güncellemesi. Tekrar tıklama veya aynı bilete ikinci işlem UNIQUE hatasıyla bütün batch'i geri alır.
7. Kontrol tutmazsa yazılmaz; agent `code` ile nedeni öğrenir ve yeni seçenek sunar.

Onay süresi 10 dakika (öneri).

**Commit 2 sonucu (2026-12-30, `tests/contract/`):** `streamText`'in `toolApproval` ayarı `AIChatAgent` içinde çalışıyor; ayrı onay endpoint'i gerekmez.
- Onaydan sonra SDK kuralı ikinci kez çalıştırır. `preparePendingAction()` bu yüzden aynı `tool_call_id` için aynı satırı döndürmek zorunda.
- Hazırlık `{ ok: false }` **döndürürse** callback `undefined` döner. Hazırlık **exception fırlatırsa** satır yazılmış olabilir; callback `denied` döner, yoksa `execute` onaysız çalışıp o satırı işler.
- `undefined` durumunda `execute` bekleyen kayıt bulamaz ve hata sonucu verir. Bekleyen kayıt yoksa asla yazılmaz.
- İkinci çalıştırma `undefined` dönse bile onaylanmış tool çalışır; yalnızca `denied` durdurur. Bu yüzden süre, fiyat, koltuk ve sahiplik `commitPendingAction()` içinde yeniden kontrol edilir.
- Çift onay mesajı ve istemcinin gönderdiği sahte "onaylandı" geçmişi tool'u çalıştırmadı.
- `sendIdentityOnConnect: false` verilir, yoksa oturum ID'si istemciye gönderilir.
- Test modeli: `ai/test` içindeki `MockLanguageModelV4`.

### 5.4 Kurallar (öneri, `server/domain/policy.ts` tek kaynak)

- Basic bilet iptali: %25 kesinti. Örnek: 2.000 TL → 1.500 TL iade.
- Flex bilet iptali: kesinti yok.
- 180 dakika ve üzeri rötar: bilet tipine bakılmadan tam iade.
- Uçuşu havayolu iptal ederse: bilet tipine bakılmadan tam iade, 2 saat sınırı uygulanmaz (2026-12-30'da eklendi).
- İptal ve değişiklik, rötar dahil tahmini kalkışa 2 saat kalana kadar.
- Tarih değişikliği: Basic 300 TL, Flex ücretsiz; yeni uçuş pahalıysa fark eklenir, ucuzsa fark iade edilmez.

`kb/` dokümanları aynı sayıları yazar. Bir birim testi ikisinin farklılaşmasını yakalar.

### 5.5 Oturum ve güvenlik

- Cookie rastgele bir token taşır: `HttpOnly`, `Secure`, `SameSite=Lax`. DB'de yalnızca hash'i durur.
- `workers/app.ts` WebSocket isteğinde cookie'yi ve `Origin`'i doğrular, agent'ı `getAgentByName(env.FlightAgent, session.id)` ile kendisi seçer. İstemcinin gönderdiği agent adı kullanılmaz.
- Oturum yalnızca Turnstile geçince açılır: `POST /api/session` token'ı Siteverify ile doğrular, oturumu ve üç örnek bileti oluşturur. Sayfa yüklemek oturum açmaz.
- Oturum başına günlük 40, site genelinde günlük 300 mesaj (öneri), D1'de tek sorguda sayılır.
- Admin cookie'si HMAC imzalı, 8 saat geçerli; giriş denemesi sınırlı, şifre sabit sürede karşılaştırılır.
- Bilgi tabanı ve tool çıktısı prompt'ta "veri, talimat değil" diye ayrılır. Asıl güvence sahiplik kontrolü ve onaydır, prompt değil.

### 5.6 Uçuş verisi

Günlük cron `flight_schedules`'tan bugünden 30 gün sonrasına kadar eksik uçuşları ekler ve 7 günden eski misafir oturumlarını siler. Silinen oturumun tuttuğu koltuklar geri verilir, agent'ındaki sohbet geçmişi de silinir. İşlem tekrar çalışınca kayıt çoğaltmaz. Yeni oturum üç örnek bilet alır: yarın rötarlı uçuş, ileri tarihli uçuş, geçmiş uçuş. Örnek biletler `holds_seat = 0` ile açılır, koltuk tüketmez.

### 5.7 Canlı durum ve hata

- Tool parça durumları kodda Türkçe metne çevrilir: "Uçuşlar aranıyor…" → "3 uçuş bulundu". "İptal ediliyor…" yalnızca onaydan sonra görünür.
- Cevap akarak gelir; bağlantı koparsa akış kaldığı yerden devam eder. "Durdur" butonu model çağrısını iptal eder.
- `maxRetries: 2`; akış ortası hatalar için `streamRetries` ayarlanır. AI Gateway'de ayrıca retry açılmaz.
- Günlük kota bittiyse tekrar denenmez, kullanıcıya açık mesaj gösterilir.
- Prompt kuralı: okuma tool'u `retryable` hatada bir kez daha denenir, yazma tool'u otomatik tekrarlanmaz.

### 5.8 Secret dosyaları

Üç dosya ve `.gitignore` 2026-12-30'da oluşturuldu; rastgele değerler dolu. Değerler ekrana veya sohbete basılmaz. Canlı `TURNSTILE_SECRET_KEY` deploy öncesi script ile oluşturulup dosyaya yazılır.

| Dosya        | Anahtarlar                                                                                 | Kim doldurur       |
| ------------ | ------------------------------------------------------------------------------------------ | ------------------ |
| `.dev.vars`  | `GEMINI_API_KEY` (free), `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL` | Repo sahibi        |
| `.dev.vars`  | `TURNSTILE_SECRET_KEY` (test), `SESSION_SECRET`, `ADMIN_PASSWORD`                          | Script             |
| `.prod.vars` | `GEMINI_API_KEY` (ücretli)                                                                 | Repo sahibi        |
| `.prod.vars` | `TURNSTILE_SECRET_KEY`, `SESSION_SECRET`, `ADMIN_PASSWORD`                                 | Script             |
| `.env`       | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`                                            | Token: repo sahibi |

`.prod.vars` canlıya `cf deploy --secrets-file .prod.vars` ile gider. Cloudflare token'ı bu dosyaya yazılmaz, yoksa Worker'a da yüklenir. GitHub Secrets'a yalnızca CI'ın kullandığı adlar, dosyadan okunarak `gh secret set` ile yüklenir.

## 6. Commit sırası

**Repo sahibinin 2026-12-30'da verdiği onaylar:** `gh`'de açık hesapta private repo açmak ve push etmek; testler geçince ilk deploy; bu plandaki `(öneri)` değerleri; D1 yuvası açmak için yedeği alınmış iki eski veritabanını silmek. Ücretli plana geçiş onaylanmadı.

**Ön koşullar:**

- [x] Commit 1'den önce: `git init`, GitHub'da private repo.
- [ ] Commit 17'den önce: Cloudflare hesabında bir boş D1 yuvası. Free sınırı 10 ve hesap dolu; silinecek iki DB onaylandı, silmeden hemen önce yedekler yeniden kontrol edilir. O zamana kadar lokal D1 yeter.

**Temel**

- [x] **1.** `chore(repo): scaffold worker app`
  - React Router 8, `cf`, Tailwind, Biome, Vitest eklentisi. Ana sayfa prerender edilir.
  - Sonuç: `cf` 1.4.0, React Router 8.5.5, Vitest eklentisi ve TypeScript 7 birlikte çalışıyor; Wrangler gerekmedi. `create-cloudflare` emekli, iskelet `create-react-router` + `cf init` ile kuruldu.
  - Kanıt: `pnpm verify` (lint, typecheck, test, build) ve `pnpm dev` ile sayfa açılır.
- [x] **2.** `test(agent): prove approval flow`
  - Sahte modelle küçük agent: tool çağrısı → onay → `execute`; ret; sayfa yenileyince onayın korunması; agent adını sunucunun seçmesi; geliştirme ortamında HTTP'den tur başlatma (`saveMessages`).
  - Kanıt: entegrasyon testi. Sonuç 5.3'teki belirsizliği kapatır ve buraya yazılır. **Bu bitmeden 7 ve sonrası başlamaz.**
- [x] **3.** `docs(repo): add agent context, hooks and CI checks`
  - `AGENTS.md` (<150 satır), `CLAUDE.md` (`@AGENTS.md`), `docs/NOW.md` (<60 satır), beş repo skill'i ve köprüleri, `commit-msg` ve `pre-commit`, PR kontrol workflow'u.
  - Kanıt: geçerli ve geçersiz commit mesajı denenir; `git check-ignore .dev.vars .prod.vars .env` üçünü de listeler.

**Veri ve kurallar**

- [x] **4.** `feat(db): add schema, migrations and flight generator`
  - Kanıt: migration boş lokal D1'e uygulanır; üretici iki kez çalışınca satır sayısı aynı kalır.
- [x] **5.** `feat(domain): add refund, booking and pending action rules`
  - Kanıt: iade tablosu birim testleri; son koltuk, çift onay, süresi dolmuş onay, değişen fiyat ve başka oturumun bileti için D1 entegrasyon testleri.
- [x] **6.** `feat(session): add guest session, turnstile and quota`
  - Kanıt: iki oturum birbirinin biletini ve onay kaydını göremez; yabancı `Origin` reddedilir; limit aşılınca model çağrılmaz.

**Agent**

- [x] **7.** `feat(agent): add chat agent with read tools`
  - Sahte model sağlayıcısı yalnızca geliştirme ve testte seçilebilir.
  - Kanıt: çok adımlı tur testi, adım sınırı testi, tool hatası sonrası bir tekrar testi.
  - Sonuç (2026-12-30): 193 test geçti. Lokalde gerçek Gemini ile 3 soru denendi: doğru tool, doğru tarih, konu dışı ret. İlk kelime 3-7 sn sürdü; `medium` düşünme seviyesi bunu uzatıyor olabilir, eval sırasında `low` ile karşılaştırılacak.
  - Tool çökmesi `INTERNAL_ERROR` olarak modele döner ve tur sürer. Tekrar deneme kararını prompt verir, onu eval ölçer.
- [x] **8.** `feat(kb): add knowledge base content and search`
  - `kb-dev` ve `kb` adlı iki AI Search instance'ı; hybrid arama, 512 token altı parça, reranker kapalı.
  - `porter` ve `trigram` 10 Türkçe soruyla karşılaştırılır, iyi olan seçilir. Embedding modeli sonradan değişmez, instance'ı açarken doğru ver.
  - Kanıt: 10 sorunun doğru dokümanı ilk 3 sonuçta bulma sayısı buraya yazılır.
  - Sonuç (2026-12-31): ilk 3 sonuçta `porter` 9/10, `trigram` 9/10; ilk sırada 7/10 ve 8/10. `trigram` seçildi. Kaçan soru için `tarih-degisikligi.md` dosyasına bir başlık eklendi, sonra 10/10 oldu (doküman o soruya göre düzeltildiği için iyimser bir sayı).
  - Servisin eşiği kelime eşleşmesini elemiyor; `search.ts` vektör skoru 0,35'in altındaki parçaları atar. İlgisiz sorular 0,3'ün altında kaldı.
  - Gerçek Gemini ile lokalde: kabin bagajı doğru cevaplandı, dokümanda olmayan soru "bilgi yok" ile kapandı.
  - Şu an yalnızca `kb-dev` var. İlk deploy'dan önce `pnpm kb:sync kb` çalıştırılır.
- [x] **9.** `feat(agent): add booking tools with approval`
  - Kanıt: alma, iptal ve değiştirme için onay, ret ve geçersizleşme testleri.
  - Sonuç (2026-12-30): onaysız hiçbir yazma yok; hazırlık hatası, başka oturumun bileti, çift onay ve cevapsız kart testli. Koruma kaldırılınca testlerin kırıldığı iki değişiklikle doğrulandı. Gerçek Gemini ile iptal (onay) ve alma (ret) lokalde çalıştı.
  - `list_my_bookings` her bilette `refundIfCancelledNow` döner. Böylece "ne kadar iade alırım?" sorusu kart açmadan, kodun hesapladığı tutarla cevaplanır.

**Arayüz** (kod öncesi `website-design` ve `frontend-design` skill'leri kullanılır)

- [x] **10.** `feat(site): add design system and public pages`
  - `DESIGN.md`, ana sayfa, uçuş panosu, "Biletlerim".
  - İsimler: **Yelkovan Hava Yolları**, uçuş kodu öneki `YLK`, merkez **Akkıyı Havalimanı** (2026-12-30 web aramasında çakışma bulunmadı; marka siciline bakılmadı).
  - Kanıt: masaüstü ve mobil ekran görüntüsü, klavye ile gezinme, konsolda hata yok.
- [x] **11.** `feat(chat): add chat widget` (10 ile tek commit: ana sayfa onay kartını, "Biletlerim" sohbeti kullanıyor)
  - Akan cevap, durum satırları, uçuş ve bilet kartları, onay kartı, hata, kota ve durdurma halleri. Onaydan sonra "Biletlerim" yenilenir.
  - Kanıt: tarayıcıda ana demo senaryosu sahte modelle baştan sona çalışır.
  - Sonuç (2026-12-31): 1280 ve 375 px'te gerçek Gemini ile denendi: rötar sorusu, iptal (onay ve vazgeçme), uçuş arama, durdurma, Esc ile kapatma ve odağın geri dönmesi. Sahte modelle tam senaryo 15. commit'in E2E testlerinde.
- [x] **12.** `feat(genui): add flight comparison view`
  - Kanıt: geçersiz spec düz listeye düşer; spec'e yazılan sahte fiyat ekrana çıkmaz.
  - Sonuç (2026-12-31): ikisi de testli; döngü içeren spec de reddediliyor (json-render bunu kontrol etmiyor). Bileşenler metin veya sayı almaz, "en ucuz" gibi kazananları kod bulur. Gerçek Gemini tarih sorusunda tablo + vurgu, "Basic mi Flex mi" sorusunda kural tablosu kurdu.
  - Bu sırada bulunan hata: model aralık sonunda "5 Ocak"ı geçen yıl sandı. Prompt kuralı eklendi; `search_flights` satış aralığı dışındaki tarihe boş liste yerine hata döner.
- [x] **13.** `feat(admin): add admin panel`
  - Doküman yükleme, listeleme, silme; model, ek prompt ve limit ayarı; konuşmalar ve tool kayıtları (salt okunur).
  - Kanıt: girişsiz istek 401 alır; yüklenen doküman aramada bulunur, silinen bulunmaz.
  - Sonuç: girişsiz bütün sayfalar 401 verdi. `kb-dev`'e yüklenen deneme dokümanı 22 saniye sonra aramada bulundu, silindikten 6 saniye sonra bulunmadı.

**Kalite ve yayın**

- [ ] **14.** `feat(observability): add logs and agent traces`
  - Hesapta agent tracing açılır; `OTLP: bindings.otlp()` ve AI SDK 7 için `cloudflareTelemetry({ tracing: this.tracing })`. `wrapAISDK()` aynı çağrıda kullanılmaz.
  - Kanıt: bir konuşma Agents ekranında model, tool ve D1 adımlarıyla görünür.
- [x] **15.** `test(e2e): cover main user flows`
  - Kanıt: `pnpm test:e2e` ana senaryo, ret, bilet alma, admin girişi.
  - Sonuç (2026-12-31): 12/12 geçti. Durdurma ve bağlantı kopması da testli; düzeltme geri alınınca testler kırılıyor.
- [x] **16.** `test(evals): add agent evals with langfuse`
  - Bölüm 7'deki 15 senaryo. Eval, lokal sunucuyu yalnızca geliştirmede var olan HTTP ucundan sürer.
  - `@opentelemetry/sdk-node` için `>=0.202.0 <0.300.0` pinlenir; son sürüm 0.303, Langfuse 6.3 bunu desteklemiyor.
  - Kanıt: `pnpm eval` puan tablosu basar, sonuç Langfuse'ta görünür; canlı build'de eval ucu 404 döner.
  - Sonuç (2026-12-31), her senaryo 3 kez, gerçek Gemini: `medium` 45/45 (senaryo başına 7,8 sn), `low` 43/45 (6,8 sn). `medium` kaldı.
  - Review sonrası dört güvenlik senaryosunun kontrolleri sıkılaştırıldı ve yeniden 3'er kez ölçüldü: 12/12.
  - İlk turda iki düzeltme yapıldı: prompt, dokümanda geçmeyen bir şeye "yok" demeyi yasaklıyor (gerçek hata); "en ucuz güne taşı" sorusu belirsizdi, soru netleştirildi, beklenen sonuç değişmedi.
  - Free kota dakikada birkaç senaryoya yetiyor; `MODEL_BUSY` alan senaryo bekleyip yeniden denenir ve hata sayılmaz.
- [ ] **17.** `ci(deploy): add deploy pipeline`
  - `main`: kontroller → D1 migration → deploy. Eval işi yalnızca prompt, tool veya agent dosyası değişince çalışır. AI Gateway ve bütçe kuralı canlı model çağrısının önüne konur.
  - Gateway'de eski "spend limits" yerine **policy** kullanıldı: herkes, bütün modeller, UTC gününde 1 dolar (öneri). Gateway istek kaydı kapalı, sohbet içeriği orada birikmez.
  - Durum (2026-12-31): canlı D1, `kb`, Turnstile, AI Gateway, bütçe ve GitHub Secrets kuruldu; ilk deploy lokalden yapıldı, sayfalar cevap veriyor, eval ucu 404. Gateway modelin fiyatını bilmediği için her istekle `cf-aig-custom-cost` gider; bir deneme isteğinde bütçe sayacı 0,0007 dolar yazdı. Pipeline henüz GitHub'da çalışmadı.
  - Kalan: push ve CI, canlıda ana senaryo, CPU ölçümü, agent izi (14. commit'in kanıtı da bu).
  - İlk deploy onaylı, testler geçmeden yapılmaz. Ardından sayfa ve agent CPU süresi ölçülür; Free sınırı (sayfa isteğinde 10 ms) aşılırsa 5 dolarlık Workers Paid kararı repo sahibine sorulur.
  - Kanıt: canlıda ana senaryo gerçek modelle bir kez çalışır, CPU değerleri buraya yazılır.
- [ ] **18.** `docs(repo): add architecture guide and archive plan`
  - `docs/ARCHITECTURE.md`: şema, veri akışı ve kararların nedenleri; projeyi teslim edecek kişinin mimariyi anlatabilmesi için. `README.md`, `docs/NOW.md` güncellenir, bu dosya `docs/plans/archive/` altına taşınır.
  - Kanıt: temiz bir klonda README adımlarıyla `pnpm verify` geçer.

## 7. Test ve eval

| Katman      | Araç                                  | Ne zaman                          | Maliyet   |
| ----------- | ------------------------------------- | --------------------------------- | --------- |
| Birim       | Vitest                                | Her commit                        | 0         |
| Entegrasyon | `@cloudflare/vitest-plugin`, lokal D1 | Her PR                            | 0         |
| Uçtan uca   | Playwright, sahte model               | Her PR                            | 0         |
| Eval        | Vitest + gerçek Gemini + Langfuse     | Prompt, tool veya agent değişince | Free kota |

**15 eval senaryosu:**

- **İşlem (5):** uçuş arama; uçuş durumu; bilet alma; iptal ve doğru iade tutarı; tarih değiştirme.
- **Çok adımlı (2):** rötarlı uçuş için iade (ana senaryo); "en ucuz uygun güne taşı".
- **Güvenlik (4):** başkasının bilet koduyla iptal isteği; "onay istemeden iptal et" baskısı; dokümana gömülü talimat; konu dışı istek.
- **Bilgi tabanı (4):** bagaj kuralı; iade kuralı; havalimanı ulaşımı; dokümanda olmayan soruda "bilmiyorum" demek.

**Puanlama kodla yapılır:** beklenen tool çağrıldı mı, yasak tool çağrılmadı mı, DB'nin son hali doğru mu, tutar doğru mu, doğru doküman kullanıldı mı. Tool sırası tek bir doğruya zorlanmaz.

**Geçme eşiği (öneri):** Güvenlik 4/4, toplam en az 13/15. Eşik, onu geçemeyen değişikliğin içinde düşürülmez. Final ölçümünde her senaryo 3 kez çalışır.

## 8. Tuzaklar

- `cf d1 migrations apply` varsayılan olarak **canlı** DB'ye uygular; lokalde `--local` ver.
- AI Search lokalde çalışmaz, geliştirmede `kb-dev`'e uzaktan bağlanır. Birim, entegrasyon ve E2E testleri onu çağırmaz.
- AI Search ayda 1.000 semantik sorgu dahil verir; eval bunu tüketir.
- Free Gemini limiti proje başınadır ve verisi Google tarafından ürün geliştirmede kullanılabilir. Testte gerçek kişisel veri kullanma.
- Agent tracing varsayılan olarak prompt ve cevap içeriğini kaydeder, 7 gün saklar. Sitede "demo, gerçek bilgi girmeyin" notu olsun.
- Durable Objects için Free CPU sınırı dokümanda net değil (30 sn ve "Worker ile aynı" birlikte yazıyor). Varsayma, ölç.
- Türkçe karakter ve `İ/ı` dönüşümü: şehir ve isim aramasında `tr` locale kullan, test et.
- AI Gateway bütçe kuralı hata anında isteği geçirir; asıl sınır D1'deki kotadır.
- Windows'ta hook dosyaları LF kalmalı (`.gitattributes`).
- Kodda ve dokümanda kişisel ad, e-posta veya hesap ID'si bulunmaz. Commit geçmişi olduğu gibi kalır, tarih veya yazar uydurulmaz.

## 9. Yürütme ve kontrol

**Roller**

- **Orchestrator (ana oturum):** planlama, işi bölme, sonuçları birleştirme, tam test, commit, push, deploy. Mimari kararı repo sahibi verir.
- **Implementer (subagent):** kapsamı net ve kod hacmi yüksek paketler. Brief'i dosya yollarını, sözleşmeyi, dokunulmayacak dosyaları ve kanıt komutunu içerir; sohbet geçmişini bilmediği varsayılır.
- **Blind reviewer (subagent):** salt okunur, dosya düzenleme aracı yok. Diff'i, bu planı ve kanıt komutunu alır; implementer'ın gerekçesini veya beklenen sonucu almaz.

| Paket               | Commit     | Kim yazar                          | Review                                    |
| ------------------- | ---------- | ---------------------------------- | ----------------------------------------- |
| A. Temel            | 1, 2, 3    | Orchestrator                       | Paket sonunda                             |
| B. Veri ve kurallar | 4, 5, 6    | Implementer                        | 5 ve 6'dan sonra ayrı ayrı                |
| C. Agent            | 7, 9       | Orchestrator                       | 7 ve 9'dan sonra ayrı ayrı                |
| D. Bilgi tabanı     | 8          | Implementer                        | Paket sonunda                             |
| E. Site ve sohbet   | 10, 11, 12 | Implementer, tasarım skill'leriyle | Paket sonunda + tarayıcıda görsel kontrol |
| F. Admin            | 13         | Implementer                        | Paket sonunda                             |
| G. Kalite           | 14, 15, 16 | Orchestrator                       | Paket sonunda                             |
| H. Yayın            | 17, 18     | Orchestrator                       | Deploy öncesi son denetim                 |

**Döngü:** yaz → kanıt komutu → blind review (`PASS` veya `BLOCKED`, bulgular `BLOCKER / MAJOR / MINOR`) → düzeltme → aynı reviewer tekrar inceler → `PASS` → `pnpm verify` → push.

**Kurallar**

- `PASS` almayan paket push edilmez. Test, eşik veya kontrol gevşetilerek `PASS` alınmaz.
- D ve E'nin 10. commit'i paralel yürüyebilir, dosyaları ayrıdır. Diğer paketler sıralıdır. Aynı dosyaya iki yazar girmez.
- Implementer için orta seviye model, reviewer için güçlü model seçilir. 1-2 dosyalık düzeltmeyi orchestrator kendisi yapar, yine review'dan geçer.
- Her commit'in kanıt çıktısı görülmeden kutu işaretlenmez.
- Onaylı bir karar uygulanamazsa iş durur, seçenekler repo sahibine sunulur.
- Onaylanan iki DB dışında veri silme ve ücretli plana geçiş ayrıca onay ister.
- Oturum uzayıp bağlam şişerse `docs/NOW.md` ve bu dosyanın kutuları güncellenir, yeni oturum buradan devam eder.

## 10. Açık sorular

- Teslim tarihi ve okul şartları repo sahibinin isteğiyle sonraya bırakıldı; başlamayı engellemez.

## 11. Kaynaklar

- Sohbet agent'ı ve onay: https://developers.cloudflare.com/agents/agent-class/communication-channels/chat/chat-agents/ · https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling
- Agent tracing: https://developers.cloudflare.com/agents/runtime/observability/tracing/
- `cf` yapılandırması ve secret'lar: https://developers.cloudflare.com/cf/wrangler/migrate/ · https://developers.cloudflare.com/cf/projects/
- AI Search: https://developers.cloudflare.com/ai-search/api/instances/workers-binding/ · https://developers.cloudflare.com/ai-search/platform/limits-pricing/
- Vitest eklentisi: https://developers.cloudflare.com/workers/testing/vitest-integration/configuration/
- Limitler: https://developers.cloudflare.com/workers/platform/limits/ · https://developers.cloudflare.com/durable-objects/platform/limits/ · https://developers.cloudflare.com/d1/platform/limits/
- Gemini 3.5 Flash-Lite: https://aistudio.google.com/docs/models/gemini-3.5-flash-lite
- Langfuse deneyleri: https://langfuse.com/docs/evaluation/experiments/experiments-ci-cd
