// Realistic passenger questions, some with typos or without Turkish characters, and the document
// that answers each. Reused whenever the documents or search settings change.
export const QUESTIONS: { question: string; document: string }[] = [
  { question: "Basic biletle yanıma kaç kilo bavul alabilirim?", document: "bagaj.md" },
  { question: "biletimi iptal edersem ne kadar kesinti olur", document: "iptal-ve-iade.md" },
  { question: "ucusumu baska gune almak istiyorum ucreti ne", document: "tarih-degisikligi.md" },
  {
    question: "havayolu seferi iptal etti otel veriyor musunuz",
    document: "gecikme-ve-iptal-edilen-ucus.md",
  },
  { question: "bnis kapsi kacta kapaniyor", document: "check-in-ve-binis.md" },
  { question: "7 aylik hamileyim uçabilir miyim", document: "cocuk-ve-hamile-yolcular.md" },
  { question: "tekerlekli sandalye isteyebilir miyim", document: "ozel-yardim.md" },
  { question: "kedimi ucakta yanima alabilirmiyim", document: "evcil-hayvan.md" },
  { question: "powerbank valize konur mu", document: "yasakli-maddeler.md" },
  {
    question: "havalimanina sehirden nasil gidilir otopark var mi",
    document: "istanbul-havalimani.md",
  },
];
