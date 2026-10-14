// One alert of alerts.json: the product code of its kind, when it was issued (UTC, no time zone written) and the message.
export interface SwpcAlert {
  product_id: string; // K04W, A20F, EF3A...: the kind of alert
  issue_datetime: string; // "2026-10-13 20:58:58.750"
  message: string; // lines separated by \r\n
}
