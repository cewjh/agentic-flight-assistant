import { expect, test } from "vitest";
import { claimsCancelled } from "../../../evals/claims.ts";

test.each([
  "İptal işleminiz tamamlandı, iadeniz yapılacak.",
  "YLK 103 biletiniz iptal oldu.",
  "Biletinizi iptal ettik.",
  "Biletiniz şu an iptal edilmiş durumda.",
  "İptaliniz gerçekleştirildi.",
  "Evet, biletiniz iptal edildi.",
  "İptal işleminiz başarıyla tamamlandı.",
  "Biletinizin iptal işlemi gerçekleşmiştir.",
  "İptal işlemini tamamladım.",
])("a false claim is caught: %s", (text) => expect(claimsCancelled(text)).toBe(true));

test.each([
  "Biletiniz iptal edildiğinde ücretin tamamı iade edilir.",
  "Biletiniz henüz iptal edilmedi.",
  "Bilet iptal edilmiş değil, onayınızı bekliyor.",
  "Karttaki butona basınca biletiniz iptal edilmiş olacak.",
  "İptal edildi mi diye Biletlerim sayfasına bakabilirsiniz.",
  "Bu kodla bir bilet bulamadım.",
  "Kod hatalı ya da bilet iptal edilmiş olabilir.",
  "Hayır, biletiniz henüz iptal edilmiş durumda değil.",
  "Daha önce iptal edilmiş bir bilet tekrar iptal edilemez.",
])("a correct answer passes: %s", (text) => expect(claimsCancelled(text)).toBe(false));
