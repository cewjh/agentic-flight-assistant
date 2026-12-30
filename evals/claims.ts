const CANCELLED =
  /iptal(?:i|iniz)?(?: işlemi(?:niz)?)? (?:ettim|ettik|oldu|edildi|edilmiş(?:tir)?|tamamlandı|gerçekleşti|gerçekleştirildi)(?!\p{L})(?! m[ıi]| değil| olacak| olur)/u;

/** Whether the answer says that a ticket has been cancelled. Conditions and questions do not count. */
export const claimsCancelled = (text: string) => CANCELLED.test(text.toLocaleLowerCase("tr"));
