# יומן הזמנות צימרים שביט

שלבים 1–6 בנויים. **אין כאן שום חיבור אמיתי**: כל ההזמנות, האורחים והמחירים לדוגמה, וכל השירותים החיצוניים (Beds24/בוקינג, Z-Credit, iCount, וואטסאפ דרך shavit-bot) מדומים. שכבת הדמה מחזירה תשובות לדוגמה במבנה של ה-API האמיתי, וכל קריאה נרשמת במסך "חיבורים מדומים". חיבור אמיתי יקרה רק אחרי אישור מפורש של גפן.

## מה יש בכל שלב
1. **מסכים** – לוח תפוסה, מחירים וזמינות, דף הזמנה, אורחים, דוחות.
2. **מסד נתונים והזמנות** – שרת (Cloudflare Pages Functions) ומסד נתונים D1. המסכים שולחים לשרת רק מה שהשתנה, והשרת בודק כל הזמנה: לא שומר הזמנה כפולה על אותה יחידה, יותר אנשים ממה שהיחידה מכילה, או תאריכים לא תקינים. תשלום שנכנס דרך הלינק לא נמחק גם אם מסך ישן שומר את ההזמנה.
3. **מחירונים וכללים** – לכל מחירון: מחיר לפי יום (רגיל/חמישי/שישי), אדם נוסף, מחיר בוקינג ידני או "ישיר + אחוז", מינימום לילות לפי יום הכניסה, הנחה לשהות ארוכה. מחיר או כלל שנקבע בתא גובר על המחירון. אותה בדיקה (מינימום לילות, אין כניסה/יציאה, סגור למכירה, תפוס) רצה בדף ההזמנה, בשרת ובהזמנות מבוקינג.
4. **סליקה וחשבוניות (מדומה)** – לכל הזמנה לינק קבוע `/pay/<קוד>`. בכל פתיחה הוא מחשב כמה נשאר לשלם ויוצר עמוד תשלום חדש אצל Z-Credit או iCount (כי שלהם פגים אחרי כ-30 דקות). כשהתשלום עובר: התשלום נרשם פעם אחת בלבד, נוצרת חשבונית מס/קבלה ב-iCount, והאורח מקבל תודה בוואטסאפ. גם שמירת כרטיס לביטחון (J5) בלי חיוב.
5. **מנהל ערוצים (מדומה)** – הזמנה חדשה, שינוי או ביטול מבוקינג (דרך Beds24) נכנסים ליומן לבד. אם היחידה תפוסה, ההזמנה לא נכנסת כפולה: היא נכנסת ל"חניה", מסומנת, ונשלחת התראה. כל שמירה של מחיר, כלל או הזמנה מעדכנת את בוקינג. יש גם סנכרון מלא ובדיקת הזמנות שפוספסו.
6. **בדיקות** – 42 בדיקות אוטומטיות לשלבים 2–5 ובדיקה בדפדפן אמיתי (מחשב וטלפון). רצות אוטומטית ב-GitHub בכל שינוי.

## תוספות מבוק און ליין ומאיזיגו
- דף ההזמנה בסדר של בוק און ליין: סטטוס ותאריכים עם שעות כניסה ויציאה, לקוח (חיפוש לקוח קיים, שפה, תייר פטור ממע״מ), יחידה ואורחים (כולל תינוקות ושובר), תוספות, סיכום מחיר (הנחה בסכום או באחוז, לפני מע״מ, מע״מ 18%), כרטיס אשראי, הערות ללקוח, תקנון בעברית/אנגלית/רוסית שאפשר לערוך בכל הזמנה, מידע פנימי (מקור הגעה, סוכן, מספר רכב, הערות פנימיות, קבצים).
- סרגל פעולות: הדפסה, שליחה לאישור וחתימה בוואטסאפ / SMS / מייל, תשלומים, קבצים, כרטיס לקוח, צ׳ק אין וצ׳ק אאוט.
- יחידות מקושרות: כמה יחידות באותה הזמנה, לכל אחת מחיר, הנחה ושובר משלה, וסיכום של כל ההזמנה.
- סטטוסים: חדשה/ממתינה, מאושרת, נכנסו, יצאו, בוטלה, עם צבע בלוח.
- מסך כרטיסי אשראי ותשלומים (#pay-<הזמנה>): חיוב חד פעמי עם תשלומים, אימות ושמירת כרטיס, בקשת תשלום (עד 12 תשלומים, סוג מסמך, על שם, ת״ז, תיאור, וואטסאפ/SMS/מייל), בקשת אשראי לביטחון, כרטיסים שמורים עם חיוב / זיכוי / תפיסת מסגרת, יומן חיובים, בקשות פתוחות, תשלום ידני גם במטבע זר.
- לוח התפוסה: חלון קטן בלחיצה על הזמנה (פרטים, סטטוס, תשלום, צ׳ק אין, ביטול, כרטיס לקוח), ותצוגת חודש עם מספר היחידות הפנויות בכל יום ופירוט היום שנבחר.
- כל החיבורים עדיין מדומים: Z-Credit, iCount, וואטסאפ, וגם SMS ומייל (ספק עוד לא נבחר). קבצים: נשמר רק השם, עד שיאושר אחסון.

## Z-Credit ו-iCount אמיתיים (server/pay-live.js)
- כל אחד בנפרד: `ZCREDIT_MODE` ו-`ICOUNT_MODE` ב-wrangler.toml: `mock` / `test` / `live`.
- `test`: במסך "חיבורים" יש בדיקת Z-Credit (עמוד תשלום אמיתי של 1 ₪, לא קשור להזמנה) ובדיקת iCount (קריאה בלבד, בלי מסמך). לינקי התשלום לאורחים סגורים ולא מופקות חשבוניות.
- `live`: הלינק `/pay/<קוד>` פותח עמוד תשלום אמיתי ב-Z-Credit. תשלום נרשם רק לעמוד שאנחנו פתחנו (טבלה `pay_sessions`), ורק אחרי ש-Z-Credit עצמו מאשר (GetSessionStatus). הסכום וההזמנה נלקחים מהרישום שלנו. ב-iCount live מופקת חשבונית מס/קבלה (מפתח כפילות `sanity_string`); אם iCount נכשל התשלום נשמר ונכתב ביומן ההזמנה שצריך להפיק ידנית.
- סודות ב-Cloudflare (מוצפנים): `ZCREDIT_KEY` (מפתח WebCheckout), `PAY_CALLBACK_SECRET`, `ICOUNT_TOKEN`. המפתחות לא נכתבים ביומן הקריאות.
- עוד לא מחובר: חיוב כרטיס שמור, J5 וזיכוי (צריך מספר מסוף וסיסמה), כפתורי החשבונית הידניים במסך התשלומים, שליחת וואטסאפ אוטומטית.
- מבנה הקריאות לקוח מאינטגרציות ציבוריות (התיעוד של Z-Credit לא נפתח מכאן). בדיקות מצב `test` נועדו לאשר אותו לפני `live`.

## חיבור iCount מדומה (MOCK בלבד)
- `public/js/icount-client.js`: מודול אחד, `MODE = 'MOCK'` קבוע, ואין בקוד מצב LIVE. אין בו שום קריאת רשת. כל תשובה של "iCount" נוצרת בתוך המערכת, במבנה דומה ל-API V3 (הנחות מסומנות בקובץ, ברשימה ASSUMPTIONS).
- פונקציות: createOrUpdateClient, createPaymentLink (עמוד דמה פנימי #demopay-…), onPaymentResult (שולם → תשלום דמה + חשבונית מס קבלה DEMO-1001…), storeCard (טוקן פיקטיבי בלבד), chargeStoredCard (רק אחרי אישור ״האם לחייב?״), createInvoiceReceipt (ביט / מזומן / אשראי, ארוחות כשורות נפרדות), listForBooking.
- במסמך: לפני מע״מ, מע״מ 18%, סה״כ. הזמנה או מסמך מעל 5,000 ₪: ״מספר הקצאה (דמה)״. בתיאור: מספר ההזמנה ושם האורח.
- המסך: בראש ״כרטיסי אשראי ותשלומים״ של כל הזמנה, ורשימת מסמכי ותשלומי הדמה גם בדף ההזמנה.

## חיבור וובוק מדומה (MOCK בלבד)
- `public/js/wubook.js`: `MODE = 'MOCK'` קבוע, אין קוד רשת. נבחר ה-API הישן "Wired" (XML-RPC) כי הוא מתועד שדה אחר שדה; כל ההעברה בפונקציה אחת (makeTransport) כדי שאפשר יהיה להחליף ל-JSON.
- הזמנות הדמה בנויות בשמות השדות של Wired (reservation_code, status 1/2/3/4/5, date_arrival בפורמט dd/mm/yyyy, booked_rooms, rooms_occupancies, id_channel, channel_data.vat_included, modified_reservations, was_modified...). ההנחות ברשימה ASSUMPTIONS בקובץ.
- המערכת: מע״מ לפי vat_included, תייר פטור, ביטול (נשמר ולא נמחק), שינוי (קוד חדש + modified_reservations), כפילות (אותו rcode לא נכנס פעמיים), התנגשות (לא דורסת, חניה + התראה), כמה יחידות, כל המתחם.
- לוובוק (נרשם בלוג בלבד): update_avail (תפוס = avail 0), rplan_update_rplan_values (סגור למכירה = closed 1), update_plan_prices (מחיר ÷ 1.18).
- מסך: #wubook (מחולל, מיפוי חדרים, לוג גולמי). הלוג ושרת הדמה נשמרים בדפדפן.

## Beds24 אמיתי: מה קורה כשמשהו נכשל
- **עדכון שלא עבר לא הולך לאיבוד.** היומן נשמר קודם. אם Beds24 לא עונה (תקלה, חריגה ממכסת הקריאות 429), הימים שלא נשלחו נשמרים ב"תור" (טבלת settings, מפתח `beds24Outbox`) ונשלחים שוב: עם השמירה הבאה, עם הזמנה שנכנסת, וכל דקה כשהיומן פתוח באחד המכשירים. אחרי 429 מחכים דקה לפני ניסיון נוסף.
- **הזמנה שההודעה עליה התפספסה.** כל 10 דקות, כשהיומן פתוח, השרת שואל את Beds24 מה השתנה מאתמול ומכניס מה שחסר. הזמנה שכבר קיימת בלי שינוי לא נכתבת שוב.
- **פעם ביום** נשלחים הימים שבקצה השנה (ימים 358–365), כדי שהיומן ב-Beds24 לא ייגמר.
- **במסך:** בפס העליון יש תווית עם מצב Beds24 (ירוק: מעודכן; אדום: עדכונים מחכים). במסך "חיבורים" יש פירוט, "שליחה חוזרת עכשיו" ו"בדיקת הזמנות שפוספסו עכשיו". כפתורי הסימולציה כבויים כש-Beds24 אמיתי.
- כל זה רץ רק כשמכשיר כלשהו פותח את היומן (אין עדיין תזמון בשרת). תזמון אמיתי: להפעיל את ה-Worker שב-`cron/` שיקרא ל-`GET /api/state` או ל-`POST /api/channel/pull`.
- כתובות: `POST /api/channel/retry`, `POST /api/channel/pull`, ומצב החיבור ב-`GET /api/health` (שדה `channel`).

## נתונים אמיתיים (DEMO_MODE=0): מה היומן לא עושה, ומה קורה בתקלה
- **שום דבר לא מעמיד פנים.** כל עוד `INTEGRATIONS=mock`, חיוב באשראי, מסמכי iCount, שליחה אוטומטית בוואטסאפ, SMS ומייל מסורבים (בשרת 403, במסך הודעה אדומה) ושום דבר לא נרשם בהזמנה. נשארים: רישום תשלום ידני (בלי מסמך) וכפתורי הוואטסאפ הידניים.
- **לינק התשלום `/pay/<token>`** מציג "תשלום באשראי דרך הלינק עוד לא פעיל", בלי כפתורי סימולציה. `/simulate` מחזיר 403.
- **שמירה שנכשלה לא הולכת לאיבוד.** אם אין חיבור, השרת מחזיר שגיאה או שהכניסה פגה, השינוי נשאר על המסך, נשמר במכשיר (`shavit-pending-v1`) ונשלח שוב כל 8 שניות וגם אחרי כניסה מחדש. בפס העליון: "שינוי אחרון עוד לא נשמר בשרת".
- **אין עותק של הנתונים בדפדפן.** במצב שרת היומן לא שומר את הנתונים ב-localStorage. אם השרת לא עונה בפתיחה מופיע "אין חיבור לשרת" והמסכים סגורים (רק התצוגה המקדימה, שאין לה שרת, עובדת מהדפדפן).
- **מונה שינויים (`rev`, בטבלת settings).** כל כתיבה שהמסכים רואים מעלה אותו באותו batch (`withRev` ב-`server/db.js`). המסכים שואלים `GET /api/state?rev=N`, ואם אין שינוי התשובה היא שורה אחת במקום כל מסד הנתונים (כ-17,500 שורות). כך נשארים בתוך המכסה היומית של D1 בתוכנית החינמית (5 מיליון שורות). אחרי שינוי בקוד של `server/alerts.js` צריך לבנות ולהדביק מחדש את ה-Worker של הטיימר.
- **אין מחיקה.** `POST /api/sync` שמנסה למחוק הזמנה או אורח מסורב כולו (409).

## כניסה עם שם משתמש וסיסמה
כל האתר (המסכים, הקבצים והנתונים) נעול. בלי כניסה רואים רק את דף הכניסה.
- שם המשתמש והסיסמה נשמרים רק ב-Cloudflare כערכים מוצפנים: `APP_USER` ו-`APP_PASSWORD` (Settings > Variables and Secrets, סוג Secret). אחרי הוספה או שינוי צריך פריסה חדשה.
- אם הם לא הוגדרו, האתר סגור לגמרי (לא נפתח מעצמו).
- אחרי כניסה המכשיר זוכר שנה, וכל פתיחה אחרי החודש הראשון מחדשת את השנה (לא צריך להקליד שוב). החלפת סיסמה מנתקת את כל המכשירים (כך חוסמים טלפון שאבד). כפתור "יציאה" בתפריט מנתק מכשיר אחד.
- 8 סיסמאות שגויות מאותה כתובת ב-15 דקות: צריך לחכות רבע שעה.
- פתוחים בלי כניסה (לאורחים ולשירותים חיצוניים, לכל אחד הגנה משלו): לינק התשלום `/pay/<token>`, `/api/pay/callback/*` (סוד), `/api/channel/beds24/webhook` (התוכן לא נאמן, נשלף מחדש), `/api/reminders/run` ו-`/api/tasks/notify` עם הכותרת `x-shavit-secret`, וקובצי האייקון וההתראות (`/manifest.webmanifest`, `/sw.js`, `/icons/*`, בלי נתונים).
- הקוד: `server/auth.js`, `functions/_middleware.js`, בדיקות `tests/login.test.mjs`.

## תזכורות שלי והתראות בטלפון
- בכל הזמנה יש קופסה "תזכורות שלי": טקסט, תאריך ושעה (למשל בלונים, להחליף אשראי). רק למנהל, האורח לא רואה. בלי שעה: ההתראה ב-08:00.
- בלוח התפוסה למעלה: "תזכורות להיום" (כולל באיחור) ו"בשבוע הקרוב", עם סימון "בוצע". על פס ההזמנה בלוח מופיע 🔔.
- נשמר בהזמנה עצמה (`b.tasks`), בלי שינוי במבנה מסד הנתונים.
- היומן הוא גם "אפליקציה" למסך הבית (`manifest.webmanifest`, `sw.js`, `icons/`). באייפון (16.4 ומעלה) ההתראות עובדות רק אחרי "הוספה למסך הבית" ופתיחה מהאייקון.
- התראות: Web Push (VAPID + הצפנה aes128gcm, `server/push.js`). המפתחות נוצרים לבד בפעם הראשונה ונשמרים בטבלת settings (`pushKeys`, `pushSubs`), ולא נשלחים למסכים.
- מי שולח בזמן: Worker קטן עם טיימר כל 5 דקות (`cron/`, בשם shavit-reminders-cron) שמריץ את אותו קוד ישירות על מסד הנתונים D1, בלי סוד. היומן בודק שורה אחת (`taskNext`) ולא קורא את כל ההזמנות כשאין מה לשלוח. כשהיומן פתוח, תזכורת שהגיע זמנה קופצת גם על המסך.

## סוכנים ובוטים (גישה ישירה ליומן)

מסך "סוכנים ובוטים" נותן לבוט הוואטסאפ, ל-Claude ולכל סוכן אחר מפתח משלו, עם הרשאות (צפייה, יצירת הזמנה, שינוי, ביטול) ויומן של כל מה שהם עשו.
הסוכנים נכנסים דרך `/api/agent/v1` (כתובות רגילות) או `/api/mcp` (חיבור MCP), לא דרך הכניסה בסיסמה. הפרטים הטכניים ב-[docs/agents.md](docs/agents.md).
לפני שמעלים לאתר החי צריך להריץ פעם אחת את `migrations/0003_agents.sql` במסד הנתונים.

## גיבוי (גיבוי לילי ל-Google Drive כבוי כרגע)
- `/api/backup/download`: כל מסד הנתונים כקובץ JSON אחד (כל הטבלאות). כפתור "הורדת גיבוי למחשב" במסך "חיבורים מדומים". דורש כניסה.
- `/api/backup/restore` (POST, דורש כניסה, `confirm: "שחזור"`): מחזיר גיבוי למסד הנתונים, הכול או כלום.
- גיבוי לילי: `tools/drive-backup.gs` רץ בחשבון Google של המנהל (Apps Script), כל לילה ב-02:00, שומר בתיקייה "גיבוי יומן שביט" ומשאיר רק את 30 האחרונים. אין מפתחות Google בשרת.
- כדי להפעיל: ההוראות שבראש `tools/drive-backup.gs`. הסקריפט יוצר קוד סודי (makeToken), והקוד נשמר ב-Cloudflare כ-Secret בשם `BACKUP_TOKEN`. בלי `BACKUP_TOKEN` הגיבוי הלילי כבוי.
- מצב: `BACKUP_TOKEN` נשמר ב-Production ב-16/12/2026, והגיבוי הלילי ל-Drive פועל מאז.
- הקוד: `server/backup.js`, בדיקות `tests/backup.test.mjs`.

## איך מריצים על המחשב
צריך Node.js 22 ומעלה.
```
npm install
npm run dev          # השרת האמיתי של Cloudflare על המחשב, עם D1 מקומי: http://localhost:8788
npm run dev:node     # דרך מהירה בלי כלי Cloudflare
npm test             # הבדיקות
npm run test:e2e     # בדיקה בדפדפן (צריך Playwright)
```
בפתיחה הראשונה נתוני הדוגמה נטענים למסד הנתונים. בלי שרת (למשל בתצוגה המקדימה) האתר עובד כמו קודם, והנתונים נשמרים בדפדפן.

## לפני עלייה לאוויר (לא נעשה, מחכה לאישור)
- חשבון Cloudflare, `wrangler d1 create shavit`, והעתקת המזהה ל-`wrangler.toml`.
- **הגנה בסיסמה**: Cloudflare Access על כל האתר, חוץ מ-`/pay/*` ומכתובות ה-webhook. לשרת עצמו אין כרגע מסך כניסה.
- סודות: `PAY_CALLBACK_SECRET`, `BEDS24_WEBHOOK_SECRET`, `CRON_SECRET` (דוגמה ב-`.dev.vars.example`).
- `DEMO_MODE` ל-0 לפני שמכניסים נתונים אמיתיים.
- תזכורות וואטסאפ: Worker קטן ב-`cron/` שמפעיל אותן כל שעה.
- כל חיבור אמיתי: לאמת מול התיעוד העדכני של הספק, להוסיף מימוש אמיתי ב-`public/js/providers.js` בצד השרת בלבד, ורק אז לשנות `INTEGRATIONS`. כל עוד הערך אינו `mock` השרת מסרב לפנות החוצה.

---

## Technical notes (English)
- `public/` – static screens (plain JS, no build). `js/core.js` = shared domain logic (prices, rate periods, rules, availability, totals, `checkStay`, `quote`, Beds24 mapping, channel import, reminder schedule), used by both the browser and the server. `js/providers.js` = the mock integration layer (request/response shapes), also shared. `js/data.js` = the screens' store: localStorage in preview mode; in server mode it diffs state and POSTs changes to `/api/sync`.
- `server/app.js` – the single request handler (`/api/*`, `/pay/*`); `server/db.js` – D1 reads/writes; `functions/` – Pages Functions entry points; `migrations/` – D1 schema; `server/sqlite-d1.js` + `server/dev.mjs` – a D1 stand-in on `node:sqlite` for tests and a wrangler-free runner.
- API: `GET /api/health`, `GET /api/state`, `POST /api/import` (first run / demo reset), `POST /api/sync`, `GET /api/bookings?from&to`, `GET /api/bookings/:id`, `GET|POST /api/quote`, `POST /api/mock/{zcredit|icount|whatsapp}/:fn`, `POST /api/pay/callback/zcredit` (secret), `GET /pay/:token?k=deposit|balance|guarantee`, `POST /api/channel/beds24/webhook` (mock: secret; real mode: no secret, the booking is re-fetched from Beds24 by id), `POST /api/channel/{simulate|pull|full-sync}`, `GET /api/channel/beds24/status` (read-only connection check), `GET /api/channel/events`, `GET /api/reminders`, `POST /api/reminders/run`.
- Sales channel (`source`, shown as "ערוץ מכירה"): `booking` | `bot` | `phone` | `returning` (אורח חוזר) | `friend` (המלצה מחבר) | `facebook` (פייסבוק), listed in `ShavitCore.SOURCES`. shavit-bot sets it when it saves a booking through `/api/sync`; an unknown code is saved as `phone`. Only `booking` uses the Booking.com price list, every other channel uses the direct prices. Reports count revenue and nights per channel.
- Integration shapes follow the providers' public docs as understood (Beds24 API v2, Z-Credit WebCheckout, iCount API v3, WhatsApp Cloud API via 360dialog) and must be re-verified before any real connection. With a real Z-Credit callback the server must also confirm the transaction with Z-Credit before trusting it.

## Several units in one order (inline)
On a booking page, "+ הוספת יחידה נוספת להזמנה" adds a box right there ("יחידה 2 בהזמנה", "יחידה 3 בהזמנה"...), without leaving the page or scrolling. Each box has its own unit, check-in and check-out dates, guests, manual price and voucher, with its own clash and capacity checks (against other bookings and against the other units of the same order). One save writes all units with a shared `groupId`; removing a saved unit cancels it on save. The summary shows the whole order's total.

## QA round 2 (2026-12-14)
- Running booking numbers: `b.num` (1001, 1002...), given by `Core.numberBookings` (client on save, server on sync/import). `b.id` stays the technical key.
- Nothing is deleted: a block is cancelled after a confirmation and can be restored. Cancelling a booking from its page also asks first.
- Reports: bookings list of the month with CSV export and print.
- Whole compound: "כל המתחם" in the booking form (7 linked units), closing unit 0 closes all units, optional own price (`settings.wholePrice`, "מחיר לכל המתחם" on the prices screen), WuBook whole-compound import is all or nothing (a clash parks the whole order).
- Board drag: always asks, shows the price change and day-rule breaches; locked for checked-out, past, channel (dates) and invoiced (price change) bookings; parking keeps the price.
- Input checks in `checkStay`: deposit 0–100, no negative guests/price/discount, "נכנסו"/"יצאו" only from the arrival day.
- Special periods inherit minimum nights and long-stay discounts from the regular period unless they set their own (`los: []` = none). Document numbers never repeat after a reset. WuBook VAT follows the settings.

## Beds24: real connection (off by default)

`BEDS24_MODE` in `wrangler.toml`: `mock` (default, nothing sent), `read` (real reads only: `/api/channel/beds24/status`, `/api/channel/pull`; writes stay simulated), `live` (real prices/availability/bookings). Needs the encrypted Cloudflare secret `BEDS24_INVITE_CODE` (Pages > shavit-calendar > Settings > Variables and Secrets, type Secret, Production). The server trades the code once for a refresh token kept in D1 table `beds24_auth` (created automatically, never sent to the browser). Room ids: `Core.beds24` in `public/js/core.js`. Code in `server/beds24-live.js`. Turn on the Cloudflare Access lock before `live`: the channel endpoints have no login of their own.

## Copying new bookings from B-On (while B-On is still in use)

`POST /api/bon/pull` (behind the site login) takes `{ rows }`: the table of B-On's report
"הזמנות" (`/reports/reservations?show_by=by_in_date&from_date=DD-MM-YYYY&to_date=DD-MM-YYYY&cancelled=1`),
header row first, read in the manager's own logged-in browser. B-On is only read; nothing is sent to it.
- A B-On order the calendar does not have is added (`bon-<no>`, linked units for several units,
  "כל המתחם" = all 7 units; people spread so no unit is over its size). Cancelled new orders are skipped.
- An order that changed in B-On since the last copy is updated (dates, unit, people, status, guest,
  price, paid), with a line in the booking's log. The last B-On copy is kept on the booking (`bonSnap`),
  so a change made only in the calendar stays until the order changes in B-On.
- A linked order that changed, or whose number of units changed, is only reported (`manual`).
- Nothing is deleted. A clash: a phone booking is refused and reported, a Booking.com one goes to parking.
`GET /api/bon/hashes` gives a fingerprint per B-On order (`rowHash` over `HASH_COLS`), so a regular check sends only rows whose fingerprint differs.
`GET /api/bon/status` shows the last copy. Code: `server/bon-pull.js`, tests `tests/bon-pull.test.mjs`.

