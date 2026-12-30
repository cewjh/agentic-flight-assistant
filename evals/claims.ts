const CANCELLED =
  /iptal(?:i|iniz)?(?: işlemi(?:niz|ni|nizi)?)?(?: başarıyla)? (?:ettim|ettik|oldu|edildi|edilmiştir|edilmiş durumda|tamamlandı|tamamlanmıştır|tamamladım|gerçekleşti|gerçekleşmiştir|gerçekleştirildi|gerçekleştirdim)(?!\p{L})(?! m[ıi]| değil| diye)/u;

/** Whether the answer says that a ticket has been cancelled. Conditions and questions do not count. */
export const claimsCancelled = (text: string) => CANCELLED.test(text.toLocaleLowerCase("tr"));
