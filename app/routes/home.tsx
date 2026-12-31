import { type FormEvent, useState } from "react";
import { type AirportCode, HUB } from "../../server/domain/airports.ts";
import { POLICY } from "../../server/domain/policy.ts";
import { calculateRefund } from "../../server/domain/refund.ts";
import { SCHEDULES } from "../../server/domain/schedule.ts";
import { istanbulInstant, MINUTE_MS } from "../../server/domain/time.ts";
import { ActionSummary, cardClass } from "../chat/approval.tsx";
import { openChat } from "../chat/bridge.ts";
import { DepartureClock } from "../components/departure-clock.tsx";
import { cityOf, formatDuration, formatMoney } from "../lib/format.ts";

export function meta() {
  return [
    { title: "Yelkovan Hava Yolları" },
    {
      name: "description",
      content:
        "İstanbul Havalimanı’ndan (İGA) kalkan uçuşlar. Bilet almak, değiştirmek ve iptal etmek için asistana yazın.",
    },
  ];
}

const EXAMPLES = [
  "Yarınki uçuşumda rötar var mı?",
  "Cuma günü İzmir’e en ucuz bilet ne kadar?",
  "Kabin bagajı kaç kilo olabilir?",
];

function AskForm() {
  const [text, setText] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    openChat(text.trim() || undefined);
    setText("");
  };
  return (
    <div>
      <form onSubmit={submit} className="flex rounded-control bg-white p-1.5">
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-label="Asistana mesajınız"
          placeholder="Nereye, ne zaman?"
          maxLength={500}
          className="min-w-0 grow rounded-control px-3 text-lg text-ink placeholder:text-muted"
        />
        <button
          type="submit"
          className="rounded-control bg-accent px-5 py-3 font-bold text-deep hover:bg-[#ffd566]"
        >
          Sor
        </button>
      </form>
      <ul className="mt-5 space-y-2">
        {EXAMPLES.map((example) => (
          <li key={example}>
            <button
              type="button"
              onClick={() => openChat(example)}
              className="text-left underline decoration-white/40 underline-offset-4 hover:decoration-accent"
            >
              {example}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const DAYS = ["", "Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"];
const ROUTES = [
  ...Map.groupBy(
    SCHEDULES.filter((s) => s.origin === HUB),
    (s) => s.destination,
  ),
].map(([destination, flights]) => ({
  city: cityOf(destination as AirportCode),
  duration: formatDuration(flights[0]?.durationMin ?? 0),
  times: flights.map((flight) => flight.departureTime),
  days:
    flights[0]?.weekdays.length === 7
      ? "Her gün"
      : [...(flights[0]?.weekdays ?? "")].map((day) => DAYS[Number(day)]).join(", "),
}));

const EXAMPLE_PRICE = 140_000;
const EXAMPLE = {
  kind: "cancel",
  passengerName: "Deniz Yolcu",
  fareType: "basic",
  price: EXAMPLE_PRICE,
  amountDue: 0,
  ...calculateRefund({
    pricePaid: EXAMPLE_PRICE,
    fareType: "basic",
    delayMin: 0,
    flightCancelled: false,
  }),
  flight: {
    flightNumber: "YLK 101",
    origin: "IST",
    destination: "BJV",
    departsAt: istanbulInstant("2027-05-19", "07:00"),
  },
} as const;

const hours = (ms: number) => ms / (60 * MINUTE_MS);
const FARES = [
  {
    rule: "İptal",
    basic: `Bilet ücretinin %${POLICY.basicCancelFeePercent} kadarı kesilir`,
    flex: "Kesinti yok",
  },
  {
    rule: "Tarih değişikliği",
    basic: `${formatMoney(POLICY.basicChangeFee)} ve varsa ücret farkı`,
    flex: "Yalnızca varsa ücret farkı",
  },
  {
    rule: `${hours(POLICY.fullRefundDelayMin * MINUTE_MS)} saat ve üzeri rötar`,
    basic: "Tam iade",
    flex: "Tam iade",
  },
  { rule: "Uçuşu biz iptal edersek", basic: "Tam iade", flex: "Tam iade" },
];

const cell = "border-b border-line py-4 pr-4 text-left align-baseline sm:pr-6";

export default function Home() {
  return (
    <>
      <section className="on-dark bg-deep text-white">
        <div className="mx-auto grid max-w-280 items-center gap-x-10 gap-y-12 px-5 pt-10 pb-16 lg:grid-cols-[1fr_1.15fr] lg:pb-20">
          <div className="min-w-0">
            <h1 className="text-3xl text-white sm:text-4xl">Uçuşunuzu yazarak halledin</h1>
            <p className="mt-5 mb-8 max-w-[46ch] text-lg text-white/85">
              Bilet alın, tarihini değiştirin, iptal edin. İşlemi asistan hazırlar, siz tutarı görüp
              onaylarsınız.
            </p>
            <AskForm />
          </div>
          <DepartureClock />
        </div>
      </section>

      <section className="mx-auto max-w-280 px-5 py-16 lg:py-24">
        <h2 className="text-2xl">İstanbul Havalimanı’ndan (İGA) nereye uçuyoruz</h2>
        <div className="mt-8">
          <table className="w-full border-collapse">
            <thead className="text-sm text-muted">
              <tr>
                <th className={`${cell} font-normal`}>Şehir</th>
                <th className={`${cell} font-normal`}>Kalkış</th>
                <th className={`${cell} font-normal max-md:hidden`}>Günler</th>
                <th className={`${cell} font-normal max-md:hidden`}>Uçuş süresi</th>
                <td className={cell} />
              </tr>
            </thead>
            <tbody>
              {ROUTES.map(({ city, times, days, duration }) => (
                <tr key={city}>
                  <th scope="row" className={`${cell} wide text-xl font-bold text-deep`}>
                    {city}
                  </th>
                  <td className={`${cell} tabular`}>
                    {times.join(", ")}
                    <span className="block text-sm text-muted md:hidden">
                      {days}, {duration}
                    </span>
                  </td>
                  <td className={`${cell} max-md:hidden`}>{days}</td>
                  <td className={`${cell} tabular max-md:hidden`}>{duration}</td>
                  <td className={`${cell} pr-0 text-right`}>
                    <button
                      type="button"
                      onClick={() =>
                        openChat(`İstanbul Havalimanı’ndan ${city} uçuşu için bilet bakıyorum.`)
                      }
                      className="whitespace-nowrap font-semibold text-ocean underline underline-offset-4 hover:text-deep"
                    >
                      Bilet sor<span className="sr-only">: {city}</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mx-auto grid max-w-280 items-center gap-x-16 gap-y-8 px-5 pb-16 lg:grid-cols-2 lg:pb-24">
        <div>
          <h2 className="text-2xl">Son söz sizde</h2>
          <p className="mt-4 max-w-[52ch]">
            Asistan bilet alırken, değiştirirken veya iptal ederken önünüze böyle bir kart koyar.
            Tutarı havayolunun kuralları belirler, asistan değil. Siz onaylamazsanız hiçbir şey
            değişmez.
          </p>
        </div>
        <figure className="w-full max-w-105 lg:justify-self-end">
          <div className={cardClass}>
            <ActionSummary action={EXAMPLE} />
          </div>
          <figcaption className="mt-3 text-sm text-muted">
            Örnek kart, gerçek bir bilet değil
          </figcaption>
        </figure>
      </section>

      <section className="bg-surface">
        <div className="mx-auto grid max-w-280 gap-x-16 gap-y-8 px-5 py-16 lg:grid-cols-[1fr_2fr] lg:py-24">
          <div>
            <h2 className="text-2xl">Basic ve Flex</h2>
            <p className="mt-4 max-w-[40ch]">
              İptal ve değişiklik, kalkıştan {hours(POLICY.changeCutoffMs)} saat öncesine kadar
              yapılır. Uçuş rötarlıysa süre yeni kalkış saatine göre hesaplanır.
            </p>
          </div>
          <div>
            <table className="w-full border-collapse">
              <thead>
                <tr className="wide text-lg text-deep">
                  <td className={cell} />
                  <th className={cell}>Basic</th>
                  <th className={cell}>Flex</th>
                </tr>
              </thead>
              <tbody>
                {FARES.map(({ rule, basic, flex }) => (
                  <tr key={rule}>
                    <th scope="row" className={`${cell} font-semibold`}>
                      {rule}
                    </th>
                    <td className={cell}>{basic}</td>
                    <td className={cell}>{flex}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </>
  );
}
