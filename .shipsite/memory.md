# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
_(none yet)_

## Never do
_(none yet)_

## Product decisions
- 2026-12-20 · Yt Transcript 的视觉方向定为「摊开的字幕轨」：淡鼠尾草绿地面、白卡、砖红 cue 时间戳，结果是一列"时间戳 + 一句话"的字幕行；首屏不放视频、不放黄色横幅、不做下载按钮墙。 — why: 竞品一用黄色横幅和弹窗、竞品二用按钮墙、竞品三不给可读文字，都被判为访客读不到文字稿的原因；本站要赢在"文字直接在眼前、带时间戳、能搜"。 (from run_f7dbacff-19c-design)

## Open issues
- 2026-12-30 · QA keeps finding: commerce:site-payment-redirect: Preview /api/pay/status reports keysBound=false. Trace worker.mjs and imports to /api/pay/checkout and /api/pay/status. Both must use Waffo with PAYMENT_TEST_MERCHANT_ID  — why: it blocked 3 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 3×] (from run_54ebe835-410-infra-qa)
- 2026-12-30 · 2026-12-30 复测正式站结账 https://yttranscript.online/api/pay/checkout?plan=pro 仍返回 503 not_connected/waffo_404，平台运维修复仍未生效。已上报的平台故障继续由 Shipsite 处理，未改销售设置、未重复上报。 — why: 按既定规则只记分卡，避免重复上报同一故障。 (from dijiang:turn_57e7b2d1d1e246b585d2)
- 2026-12-25 · Checkout recovery (orq_r1blm1xu1o): orders persist in shipsite_pay_orders (expires_at, reminder_consent, abandoned_at, reminder_sent_at via migrations/0008); cron 23 * * * * + POST /api/pay/recovery with x-recovery-token — why: Turn 7's first build check failed the backend floor on api.resend.com + yttranscript.online fetches; removing all email-host fetches (records stay marked, reminders_suppressed_no_consent/pending counted) made it pass. Next run must not re-add an email host or  (from run_539f9e04-481)
- 2026-12-24 · Resolved 2026-12-22: /api/pay/status ready:true keysBound:true on preview env, and /pricing/ pro-annual CTA links /api/pay/checkout?plan=pro-annual returning 302 to Waffo hosted checkout — the two recurring QA blockers a — why: Verified by curl on yt-transcript-dev after deploy (turn 3): status lists all five PROD_ product ids and pro-annual checkout redirects, clearing open issues from run_dd4bf423 and run_15da1d45. (from run_b0818509-557)
- 2026-12-21 · QA keeps finding: commerce:site-payment-unwired:pro-annual:/pricing/ — the pricing page sells the "pro-annual" plan but has no checkout link for it: give that plan's call to action <a href="/api/pay/checkout?plan=pro-ann — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 4×] (from run_dd4bf423-53d-infra-qa)
- 2026-12-21 · Google sign-in now authenticates directly with GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET (backend/auth.mjs, openid email profile, state+nonce in D1, sessions in shipsite_accounts/shipsite_sessions), preferring the owner's ow — why: Owner added their own Google client in Studio (2026-12-21); verified on yt-transcript-dev (config google:true, start 302 to accounts.google.com with own client_id+callback, forged state 400, session/me/logout OK); production still runs old code (start 503) unt (from run_417e0683-d03)
- 2026-12-20 · Yt Transcript 首页草稿的工具卡在空态偏矮（不足页眉以下首屏三分之一）；工程师应让白卡占满首屏并保持空态高度。页脚联系邮箱站长尚未提供。 — why: 2026-12-20 设计渲染显示标题下卡片仅约 200px 高；P38 要求每页页脚有真实邮箱。 (from run_c3adc01b-a41)

## Lessons
- 2026-12-30 · Waffo GraphQL schema: Store has NO products/orders fields and store(id:) takes String! not ID! — list products via store(id:$store){ onetimeProducts{ id } subscriptionProducts{ id } } (plain lists, no first/nodes); and p — why: Turns 3–5: query products(first:100){nodes} and Store.orders both fail with "Cannot query field"; fixed shape yields verified:true for all five PROD_ tiers on the dev Worker. (from run_54ebe835-410)
