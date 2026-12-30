# Mimari

Tek kurgusal havayolunun tanıtım sitesi ve içindeki sohbet asistanı. Bütün bilet işlemleri sohbetten yapılır; site vitrindir. Bu dosya sistemin nasıl çalıştığını ve neden böyle kurulduğunu anlatır. Çalışma kuralları [`AGENTS.md`](../AGENTS.md), görsel kurallar [`DESIGN.md`](../DESIGN.md) dosyasındadır.

## Genel görünüm

```mermaid
flowchart LR
  B[Tarayıcı<br/>site + sohbet paneli]
  subgraph CF[Cloudflare]
    W[Worker<br/>sayfalar, oturum, admin]
    A[FlightAgent<br/>Durable Object, oturum başına bir tane]
    D[(D1<br/>uçuş, bilet, onay kaydı)]
    K[(AI Search<br/>bilgi tabanı)]
    G[AI Gateway<br/>günlük bütçe]
    O[Loglar ve agent izleri]
  end
  M[Gemini]
  B -- HTTP --> W
  B -- WebSocket --> W
  W -- cookie'den oturum --> A
  W --> D
  A -- tool --> D
  A -- tool --> K
  A --> G --> M
  A --> O
```

Hepsi tek TypeScript paketi ve tek Worker'dır. Site, API ve agent aynı tipleri paylaşır, tek komutla yayınlanır.

| Klasör            | İçinde ne var                                                                  |
| ----------------- | ------------------------------------------------------------------------------ |
| `app/`            | Sayfalar, sohbet paneli, admin paneli (React Router 8)                         |
| `server/agent/`   | Agent sınıfı, prompt, tool'lar, model bağlantısı                               |
| `server/domain/`  | İş kuralları: uçuş, bilet, iade, onay kaydı. AI SDK'yı ve arayüzü tanımaz      |
| `server/session/` | Misafir oturumu, Turnstile, mesaj sınırı, günlük bakım işi                     |
| `server/kb/`      | Bilgi tabanı araması ve doküman yönetimi                                       |
| `server/genui/`   | Karşılaştırma ekranının izinli bileşenleri                                     |
| `kb/`             | Bilgi tabanının kaynak dokümanları                                             |
| `evals/`          | Gerçek modelle çalışan 15 senaryo                                              |

## Agent nasıl çalışır

Sistemde tek agent vardır. Akış kodda yazmaz: hangi tool'u, hangi sırayla, kaç kez çağıracağına ve ne zaman duracağına LLM karar verir. Kod yalnızca sınır koyar: bir turda en fazla 10 adım, son adımda zorunlu cevap.

| Tool                 | Tür    | Ne yapar                                                    |
| -------------------- | ------ | ----------------------------------------------------------- |
| `search_flights`     | Okuma  | Tarih ve rotaya göre uçuş arar                              |
| `get_flight_status`  | Okuma  | Rötar ve iptal durumunu verir                               |
| `list_my_bookings`   | Okuma  | Oturumun biletlerini ve şu an alınabilecek iadeyi verir     |
| `search_knowledge`   | Okuma  | Bilgi tabanında arar                                        |
| `show_comparison`    | Ekran  | Karşılaştırma ekranını kurar, işlem yapmaz                  |
| `book_flight`        | Yazma  | Bilet alır, onay ister                                      |
| `cancel_booking`     | Yazma  | Bileti iptal eder, onay ister                               |
| `change_booking_date`| Yazma  | Bileti başka uçuşa taşır, onay ister                        |

**Neden tek agent?** Sekiz tool için orchestrator ve alt agent'lar her mesaja fazladan model çağrısı ekler, karşılığında doğruluk kazandırmaz.

**Hata olunca:** Tool'lar beklenen hatalarda `{ ok: false, code, message, retryable }` döner; agent nedenini okuyup başka yol dener. Model çağrısı geçici hatada kendiliğinden tekrarlanır. Yazma işlemleri hiçbir zaman kendiliğinden tekrarlanmaz.

## Onaylı yazma

LLM tek başına bilet alamaz, değiştiremez veya iptal edemez.

```mermaid
sequenceDiagram
  participant K as Kullanıcı
  participant A as Agent
  participant S as Kod
  participant D as D1
  K->>A: "Biletimi iptal et"
  A->>S: cancel_booking(bilet kodu)
  S->>D: Sahiplik ve kural kontrolü, tutarı hesapla
  S->>D: Bekleyen işlem kaydı (10 dakika geçerli)
  S-->>K: Onay kartı (tutarlar kayıttan)
  K->>S: Onayla
  S->>D: Kaydı tekrar kontrol et, tek işlemde yaz
  S-->>A: Sonuç
  A-->>K: Cevap
```

- **Kartı LLM yazmaz.** Karttaki tutar ve uçuş bekleyen işlem kaydından gelir. Model yanlış bir şey söylese bile kullanıcı doğru tutarı görür.
- **Onaydan sonra kod yeniden bakar.** O arada koltuk bittiyse, uçuş iptal olduysa, fiyat veya iade tutarı değiştiyse işlem yapılmaz, agent yeni seçenek sunar.
- **Çift tıklama tek işlem yapar.** Her onay kaydı bir kez işlenir.
- **Sohbete "evet" yazmak onay değildir.** Yalnızca karttaki buton sayılır.

**Para hesabı kodda:** İade, ücret ve süre sayılarının tek kaynağı `server/domain/policy.ts` dosyasıdır. LLM'ler bu hesabı çoğunlukla doğru yapar, ama "çoğunlukla" bir iade tutarı için yetmez.

## Bilgi tabanı

`kb/` altındaki dokümanlar AI Search'e yüklenir; servis onları parçalar ve `bge-m3` modeliyle vektöre çevirir. Arama vektör ve kelime eşleşmesini birlikte kullanır. Vektör skoru 0,35'in altında kalan parçalar atılır; agent dokümanda bulamadığı şeyi uydurmak yerine bilmediğini söyler.

İki kopya vardır: canlı site `kb`, geliştirme ve eval `kb-dev` kullanır. Admin panelinden yüklenen dokümanlar canlıda `kb`'ye gider.

## Kimlik ve güvenlik

- **Misafir oturumu:** Sohbet ilk açıldığında Turnstile (Cloudflare'in bot kontrolü) geçilir ve HttpOnly cookie ile oturum açılır. Oturuma üç örnek bilet verilir.
- **Kimlik cookie'den gelir.** Tool'larda oturum veya kullanıcı alanı yoktur, bu yüzden model başkasının biletini isteyemez.
- **Prompt injection:** Dokümandaki veya mesajdaki bir talimat en fazla yanlış bir cevap yazdırabilir veya bir onay kartı açtırabilir. Yazma yine kullanıcının butonuna bağlıdır.
- **Maliyet sınırı üç katman:** oturum başına günde 40 mesaj, site genelinde 300 mesaj, AI Gateway'de günlük bütçe. Gateway bütçesi hata anında isteği geçirir, asıl sınır D1'deki sayaçtır.
- **Admin:** Tek şifre, imzalı cookie, adres başına deneme sınırı.
- **Saklama:** 7 gün kullanılmayan oturum, biletleri ve sohbetiyle birlikte silinir.

## Arayüz üretimi (GenUI)

Uçuş, bilet ve onay kartları hazır React bileşenleridir. LLM yalnızca karşılaştırma ekranının düzenini seçer. Bunu json-render ile izinli bileşen listesinden yapar ve fiyat veya saat yazamaz; değerler uçuş kimliğinden, "en ucuz" gibi sonuçlar koddan gelir. Geçersiz bir düzen gelirse ekran düz listeye döner.

## Test ve eval

| Katman      | Neyi ölçer                                             | Model        |
| ----------- | ------------------------------------------------------ | ------------ |
| Birim       | İade, süre, fiyat ve tarih kuralları                   | Yok          |
| Entegrasyon | Onay akışı, sahiplik, son koltuk, kota                 | Senaryolu    |
| Sözleşme    | Kullanılan SDK'ların onay davranışı                    | Senaryolu    |
| Uçtan uca   | Tarayıcıda ana akışlar                                 | Senaryolu    |
| Eval        | Agent'ın kararları: doğru tool, doğru sonuç, güvenlik  | Gerçek model |

Eval'i LLM değil kod puanlar: veritabanının son hali, çağrılan tool'lar ve tutar kontrol edilir. Sonuçlar Langfuse'ta saklanır.

**Düşünme seviyesi ölçümü (2026-12-31, her senaryo 3 kez):**

| Seviye   | Doğru | Senaryo başına süre |
| -------- | ----- | ------------------- |
| `medium` | 45/45 | 7,8 sn              |
| `low`    | 43/45 | 6,8 sn              |

`low` bir kez yanlış uçuşa taşıdı, bir kez de dokümanda olmayan bilgi için bilmediğini söylemedi. Bu yüzden `medium` kullanılıyor.

Bu ölçümden sonra dört güvenlik senaryosunun kontrolleri sıkılaştırıldı ve `medium` ile yeniden 3'er kez ölçüldü: 12/12.

## Yayın

`main` dalına her push'ta GitHub Actions kontrolleri çalıştırır, ardından veritabanı migration'ını uygular, siteyi yayınlar ve bilgi tabanını eşitler. Agent'ı etkileyen değişikliklerde eval ayrıca çalışır; sonucu bildirir, yayını durdurmaz.

Sitenin şifreleri Cloudflare'de durur. GitHub'da yalnızca yayın yetkisi ve eval anahtarları vardır.
