/* B-On style small white icon buttons. Each labelled button gets an icon; on a computer
   only the icon shows (the name is the tooltip and the screen-reader label); on a phone the name stays. */
(function () {
  const W = 'wa';
  const MAP = {
    // board + prices navigation (right = back in Hebrew)
    'שבוע קודם': ['fa-solid fa-angle-right', 'שבוע קודם'],
    'שבוע הבא': ['fa-solid fa-angle-left', 'שבוע הבא'],
    'חודש קודם': ['fa-solid fa-angles-right', 'חודש קודם'],
    'חודש הבא': ['fa-solid fa-angles-left', 'חודש הבא'],
    // booking toolbar
    'צפייה והדפסה': ['fa-solid fa-print', 'צפייה והדפסה'],
    'וואטסאפ': ['fa-brands fa-whatsapp', 'שליחה לאישור וחתימה בוואטסאפ', W],
    'SMS': ['fa-solid fa-comment-sms', 'שליחה לאישור וחתימה ב-SMS'],
    'מייל': ['fa-regular fa-envelope', 'שליחה לאישור וחתימה במייל'],
    'כרטיסי אשראי ותשלומים': ['fa-regular fa-credit-card', 'כרטיסי אשראי ותשלומים'],
    'קבצים': ['fa-solid fa-file-arrow-up', 'קבצים'],
    'כרטיס לקוח': ['fa-regular fa-address-card', 'כרטיס לקוח'],
    // my WhatsApp row
    'צ׳אט עם האורח': ['fa-regular fa-comments', 'וואטסאפ: צ׳אט עם האורח', W],
    'החשבונית מוכנה': ['fa-solid fa-file-invoice', 'וואטסאפ: החשבונית מוכנה', W],
    'לינק לתשלום באשראי': ['fa-solid fa-shekel-sign', 'וואטסאפ: לינק לתשלום באשראי', W],
    'אשראי לביטחון': ['fa-solid fa-shield-halved', 'וואטסאפ: אשראי לביטחון', W],
    'אישור הזמנה': ['fa-solid fa-check', 'וואטסאפ: אישור הזמנה', W],
    'הוראות הגעה': ['fa-solid fa-location-dot', 'וואטסאפ: הוראות הגעה', W],
    'בקשת חוות דעת': ['fa-regular fa-star', 'וואטסאפ: בקשת חוות דעת', W],
    // board popover
    'תשלום': ['fa-solid fa-shekel-sign', 'תשלום'],
    'אישור בוואטסאפ': ['fa-solid fa-check', 'אישור בוואטסאפ', W],
    'עריכת הרשימה': ['fa-solid fa-pen', 'עריכת הרשימה'],
  };
  function run(root) {
    for (const el of root.querySelectorAll('button:not([data-ico]), a.btn:not([data-ico])')) {
      const t = el.textContent.trim(), m = MAP[t];
      if (!m) continue;
      el.dataset.ico = '1';
      el.classList.add('ico');
      if (m[2]) el.classList.add('ico-wa');
      if (!el.title) el.title = m[1];
      if (!el.getAttribute('aria-label')) el.setAttribute('aria-label', m[1]);
      el.innerHTML = `<i class="${m[0]}" aria-hidden="true"></i><span class="lbl">${el.innerHTML}</span>`;
    }
  }
  run(document.body);
  new MutationObserver(() => run(document.body)).observe(document.body, { childList: true, subtree: true });
})();
