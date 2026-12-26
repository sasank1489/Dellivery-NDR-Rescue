import type { Language, PendingAction, ReasonCode, Slot } from '../../shared/types.ts';

function slotLabel(slot: Slot, lang: Language): string {
  const map: Record<Language, Record<Slot, string>> = {
    en: { morning: 'morning', afternoon: 'afternoon', evening: 'evening' },
    hinglish: { morning: 'subah', afternoon: 'dopahar', evening: 'shaam' },
    hi: { morning: 'सुबह', afternoon: 'दोपहर', evening: 'शाम' },
    ta: { morning: 'காலை', afternoon: 'மதியம்', evening: 'மாலை' },
  };
  return map[lang][slot];
}

export function buildOpeningMessage(
  reason: ReasonCode,
  lang: Language,
  opts: { brand: string; awb: string; customerName?: string; codAmount?: number }
): string {
  const name = opts.customerName ? ` ${opts.customerName.split(' ')[0]}` : '';
  const ref = `${opts.brand} (${opts.awb})`;

  const byReason: Record<ReasonCode, Record<Language, string>> = {
    CUSTOMER_NOT_REACHABLE: {
      en: `Hi${name}, we tried delivering your ${ref} order today but could not reach you. Would you like us to re-attempt delivery tomorrow or within the next 3 days (morning, afternoon, or evening)? Reply STOP to opt out.`,
      hinglish: `Namaste${name}, humne aapka ${ref} order deliver karne ki koshish ki thi par aapse sampark nahi ho paya. Kya hum kal ya agle 3 dino mein (subah, dopahar, ya shaam) dobara koshish karein? Band karne ke liye STOP likhein.`,
      hi: `नमस्ते${name}, हमने आपका ${ref} ऑर्डर डिलीवर करने की कोशिश की लेकिन आपसे संपर्क नहीं हो पाया। क्या हम कल या अगले 3 दिनों में (सुबह, दोपहर या शाम) दोबारा प्रयास करें? बंद करने के लिए STOP लिखें।`,
      ta: `வணக்கம்${name}, உங்கள் ${ref} ஆர்டரை டெலிவரி செய்ய முயற்சித்தோம் ஆனால் உங்களை தொடர்பு கொள்ள முடியவில்லை. நாளை அல்லது அடுத்த 3 நாட்களில் (காலை, மதியம் அல்லது மாலை) மீண்டும் அனுப்பலாமா? நிறுத்த STOP என பதிலளிக்கவும்.`,
    },
    ADDRESS_ISSUE: {
      en: `Hi${name}, our courier could not locate the address for your ${ref} order. Please share your complete house/flat number, a nearby landmark, and the 6-digit pincode so we can update it and re-attempt. Reply STOP to opt out.`,
      hinglish: `Namaste${name}, hamare courier ko aapke ${ref} order ka address nahi mil paya. Kripya apna poora house/flat number, paas ka landmark aur 6-digit pincode bhejein taaki hum update kar sakein. Band karne ke liye STOP likhein.`,
      hi: `नमस्ते${name}, हमारे कूरियर को आपके ${ref} ऑर्डर का पता नहीं मिल पाया। कृपया पूरा मकान/फ़्लैट नंबर, पास का लैंडमार्क और 6 अंकों का पिनकोड साझा करें। बंद करने के लिए STOP लिखें।`,
      ta: `வணக்கம்${name}, உங்கள் ${ref} ஆர்டரின் முகவரியை கண்டுபிடிக்க முடியவில்லை. தயவுசெய்து முழு வீட்டு எண், அருகிலுள்ள அடையாளம் மற்றும் 6 இலக்க பின்கோடை அனுப்பவும். நிறுத்த STOP என பதிலளிக்கவும்.`,
    },
    FUTURE_DELIVERY_REQUESTED: {
      en: `Hi${name}, you requested a later delivery for your ${ref} order. Which day (today to 3 days ahead, excluding Sundays) and slot (morning, afternoon, or evening) works best for you? Reply STOP to opt out.`,
      hinglish: `Namaste${name}, aapne apne ${ref} order ki delivery baad mein rakhne ko kaha tha. Kaunsa din (aaj se 3 din tak, Sunday chhodkar) aur slot (subah, dopahar, shaam) sahi rahega? Band karne ke liye STOP likhein.`,
      hi: `नमस्ते${name}, आपने अपने ${ref} ऑर्डर की डिलीवरी बाद में करने का अनुरोध किया था। कौन-सा दिन (आज से 3 दिन तक, रविवार छोड़कर) और समय (सुबह, दोपहर या शाम) ठीक रहेगा? बंद करने के लिए STOP लिखें।`,
      ta: `வணக்கம்${name}, உங்கள் ${ref} ஆர்டரை பிறகு டெலிவரி செய்ய கேட்டிருந்தீர்கள். எந்த நாள் (இன்று முதல் 3 நாட்களுக்குள், ஞாயிறு தவிர) மற்றும் நேரம் (காலை, மதியம் அல்லது மாலை) வசதியாக இருக்கும்? நிறுத்த STOP என பதிலளிக்கவும்.`,
    },
    CUSTOMER_REFUSED: {
      en: `Hi${name}, our courier noted that your ${ref} order was refused at delivery. Would you like to schedule another delivery attempt, or confirm returning the order to the sender (RTO)? Reply STOP to opt out.`,
      hinglish: `Namaste${name}, hamare courier ne bataya ki aapka ${ref} order accept nahi kiya gaya. Kya aap dobara delivery lena chahenge, ya ise return (RTO) karwana confirm karenge? Band karne ke liye STOP likhein.`,
      hi: `नमस्ते${name}, हमारे कूरियर ने बताया कि आपका ${ref} ऑर्डर स्वीकार नहीं किया गया। क्या आप दोबारा डिलीवरी चाहते हैं या इसे वापस (RTO) करने की पुष्टि करते हैं? बंद करने के लिए STOP लिखें।`,
      ta: `வணக்கம்${name}, உங்கள் ${ref} ஆர்டர் ஏற்கப்படவில்லை என குறிக்கப்பட்டுள்ளது. மீண்டும் டெலிவரி செய்ய விரும்புகிறீர்களா அல்லது ஆர்டரை திருப்பி அனுப்ப (RTO) உறுதிப்படுத்துகிறீர்களா? நிறுத்த STOP என பதிலளிக்கவும்.`,
    },
    COD_NOT_READY: {
      en: `Hi${name}, cash (₹${opts.codAmount ?? 0}) wasn't ready for your ${ref} order. Would you like a secure online payment link to switch to prepaid, or prefer a re-attempt when cash is ready? Reply STOP to opt out.`,
      hinglish: `Namaste${name}, aapke ${ref} order ke liye cash (₹${opts.codAmount ?? 0}) ready nahi tha. Kya hum aapko online payment link bhej dein (prepaid), ya cash ke saath dobara delivery schedule karein? Band karne ke liye STOP likhein.`,
      hi: `नमस्ते${name}, आपके ${ref} ऑर्डर के लिए नकद (₹${opts.codAmount ?? 0}) उपलब्ध नहीं था। क्या हम आपको ऑनलाइन भुगतान लिंक भेज दें या दोबारा डिलीवरी शेड्यूल करें? बंद करने के लिए STOP लिखें।`,
      ta: `வணக்கம்${name}, உங்கள் ${ref} ஆர்டருக்கு ரொக்கம் (₹${opts.codAmount ?? 0}) தயாராக இல்லை. ஆன்லைனில் செலுத்த பேமெண்ட் லிங்க் அனுப்பலாமா அல்லது மீண்டும் டெலிவரி செய்யலாமா? நிறுத்த STOP என பதிலளிக்கவும்.`,
    },
  };

  return byReason[reason][lang];
}

export function buildConfirmationPrompt(action: PendingAction, lang: Language): string {
  if (action.action === 'reattempt') {
    const slot = slotLabel(action.slot, lang);
    const map: Record<Language, string> = {
      en: `Please confirm: re-attempt delivery on ${action.date} during the ${slot} slot. Reply "Yes, correct" to confirm or share a different date/slot.`,
      hinglish: `Kripya confirm karein: delivery ${action.date} ko ${slot} slot mein dobara try karein? Confirm karne ke liye "Haan sahi hai" likhein.`,
      hi: `कृपया पुष्टि करें: क्या हम ${action.date} को ${slot} स्लॉट में दोबारा डिलीवरी करें? पुष्टि के लिए "हाँ, सही है" लिखें।`,
      ta: `தயவுசெய்து உறுதிப்படுத்தவும்: ${action.date} அன்று ${slot} நேரத்தில் மீண்டும் டெலிவரி செய்யலாமா? உறுதிப்படுத்த "ஆம், சரி" என பதிலளிக்கவும்.`,
    };
    return map[lang];
  }
  if (action.action === 'address_update') {
    const map: Record<Language, string> = {
      en: `Please confirm the updated delivery address:\n${action.line1}, Landmark: ${action.landmark}, Pincode: ${action.pincode}.\nReply "Yes, correct" to save this address.`,
      hinglish: `Kripya naya address confirm karein:\n${action.line1}, Landmark: ${action.landmark}, Pincode: ${action.pincode}.\nSave karne ke liye "Haan sahi hai" likhein.`,
      hi: `कृपया नया पता पुष्टि करें:\n${action.line1}, लैंडमार्क: ${action.landmark}, पिनकोड: ${action.pincode}।\nसेव करने के लिए "हाँ, सही है" लिखें।`,
      ta: `புதிய முகவரியை உறுதிப்படுத்தவும்:\n${action.line1}, அடையாளம்: ${action.landmark}, பின்கோடு: ${action.pincode}.\nசேமிக்க "ஆம், சரி" என பதிலளிக்கவும்.`,
    };
    return map[lang];
  }
  if (action.action === 'prepaid') {
    const map: Record<Language, string> = {
      en: `Please confirm if you would like to switch this order from COD to prepaid so we can send your payment link. Reply "Yes, correct" to confirm.`,
      hinglish: `Kya aap is order ko COD se prepaid mein badalna chahte hain taaki hum payment link bhej sakein? Confirm karne ke liye "Haan sahi hai" likhein.`,
      hi: `क्या आप इस ऑर्डर को COD से प्रीपेड में बदलना चाहते हैं ताकि हम भुगतान लिंक भेज सकें? पुष्टि के लिए "हाँ, सही है" लिखें।`,
      ta: `இந்த ஆர்டரை COD-இலிருந்து ப்ரீபெய்டுக்கு மாற்ற பேமெண்ட் லிங்க் அனுப்பலாமா? உறுதிப்படுத்த "ஆம், சரி" என பதிலளிக்கவும்.`,
    };
    return map[lang];
  }
  const map: Record<Language, string> = {
    en: `Please confirm that you want to cancel and return this order to the sender (RTO). Reply "Yes, correct" to proceed.`,
    hinglish: `Kya aap confirm karte hain ki ye order cancel karke return (RTO) kar diya jaye? Confirm karne ke liye "Haan sahi hai" likhein.`,
    hi: `क्या आप पुष्टि करते हैं कि इस ऑर्डर को रद्द करके वापस (RTO) कर दिया जाए? पुष्टि के लिए "हाँ, सही है" लिखें।`,
    ta: `இந்த ஆர்டரை ரத்து செய்து திருப்பி அனுப்ப (RTO) உறுதிப்படுத்துகிறீர்களா? தொடர "ஆம், சரி" என பதிலளிக்கவும்.`,
  };
  return map[lang];
}

export function buildSuccessMessage(
  action: PendingAction,
  lang: Language,
  opts: { paymentLink?: string } = {}
): string {
  if (action.action === 'reattempt') {
    const slot = slotLabel(action.slot, lang);
    const map: Record<Language, string> = {
      en: `Your re-attempt is confirmed for ${action.date} (${slot} slot). Our courier will contact you before delivery.`,
      hinglish: `Aapki delivery ${action.date} (${slot} slot) ke liye confirm ho gayi hai. Courier aane se pehle sampark karega.`,
      hi: `आपकी डिलीवरी ${action.date} (${slot} स्लॉट) के लिए पुष्टि हो गई है। कूरियर आने से पहले संपर्क करेगा।`,
      ta: `உங்கள் டெலிவரி ${action.date} (${slot}) நேரத்திற்கு உறுதிப்படுத்தப்பட்டுள்ளது. கௌரியர் முன் தொடர்பு கொள்வார்.`,
    };
    return map[lang];
  }
  if (action.action === 'address_update') {
    const map: Record<Language, string> = {
      en: `Your updated address (pincode ${action.pincode}) has been saved in our system. We will re-attempt delivery accordingly.`,
      hinglish: `Aapka naya address (pincode ${action.pincode}) system mein save ho gaya hai. Hum uske hisaab se delivery karenge.`,
      hi: `आपका नया पता (पिनकोड ${action.pincode}) सिस्टम में अपडेट हो गया है। हम जल्द ही डिलीवरी करेंगे।`,
      ta: `உங்கள் புதிய முகவரி (பின்கோடு ${action.pincode}) புதுப்பிக்கப்பட்டுள்ளது. அதன்படி மீண்டும் டெலிவரி செய்யப்படும்.`,
    };
    return map[lang];
  }
  if (action.action === 'prepaid') {
    const linkText = opts.paymentLink ? ` Payment link: ${opts.paymentLink}` : ' Your payment link has been triggered by the TMS.';
    const map: Record<Language, string> = {
      en: `Your order has been switched to prepaid.${linkText}`,
      hinglish: `Aapka order prepaid mein switch ho gaya hai.${linkText}`,
      hi: `आपका ऑर्डर प्रीपेड में बदल दिया गया है।${linkText}`,
      ta: `உங்கள் ஆர்டர் ப்ரீபெய்டாக மாற்றப்பட்டுள்ளது.${linkText}`,
    };
    return map[lang];
  }
  const map: Record<Language, string> = {
    en: `Your order has been marked for return to origin (RTO) as requested. Thank you for letting us know.`,
    hinglish: `Aapke anurodh par ye order return (RTO) ke liye mark kar diya gaya hai. Batane ke liye dhanyavaad.`,
    hi: `आपके अनुरोध पर यह ऑर्डर वापसी (RTO) के लिए चिह्नित कर दिया गया है। जानकारी देने के लिए धन्यवाद।`,
    ta: `உங்கள் கோரிக்கையின்படி இந்த ஆர்டர் திருப்பி அனுப்ப (RTO) குறிக்கப்பட்டுள்ளது. நன்றி.`,
  };
  return map[lang];
}

export function buildStaticMessage(
  kind:
    | 'opt_out'
    | 'abuse_close'
    | 'no_promise'
    | 'off_topic'
    | 'reminder'
    | 'escalated'
    | 'invalid_pincode'
    | 'incomplete_address'
    | 'invalid_date'
    | 'sunday_date'
    | 'ambiguous'
    | 'cancelled_action'
    | 'action_not_allowed'
    | 'tms_failure'
    | 'ask_slot'
    | 'clarify_am_pm'
    | 'clarify_pm_slot'
    | 'gibberish_address',
  lang: Language,
  extra?: string
): string {
  const m: Record<typeof kind, Record<Language, string>> = {
    opt_out: {
      en: 'You have been opted out. We will not send any further messages regarding this shipment.',
      hinglish: 'Aapko opt-out kar diya gaya hai. Is shipment ke liye aage koi message nahi bheja jayega.',
      hi: 'आपको ऑप्ट-आउट कर दिया गया है। इस शिपमेंट के लिए अब कोई संदेश नहीं भेजा जाएगा।',
      ta: 'நீங்கள் செய்திகளிலிருந்து விலக்கப்பட்டுள்ளீர்கள். இனி இந்த ஆர்டர் குறித்து செய்திகள் அனுப்பப்படமாட்டாது.',
    },
    abuse_close: {
      en: 'I am sorry for the inconvenience. I will close this chat now. If you need help later, please reach our operations desk directly.',
      hinglish: 'Asuvidha ke liye maafi chahte hain. Main is chat ko yahin band kar raha hoon. Aage madad ke liye kripya hamari operations team se sampark karein.',
      hi: 'असुविधा के लिए खेद है। मैं यह चैट यहीं समाप्त कर रहा हूँ। सहायता के लिए कृपया हमारी ऑपरेशंस टीम से संपर्क करें।',
      ta: 'அசௌகரியத்திற்கு வருந்துகிறோம். இந்த உரையாடலை இத்துடன் முடித்துக் கொள்கிறேன். உதவிக்கு எங்கள் செயல்பாட்டுக் குழுவைத் தொடர்பு கொள்ளவும்.',
    },
    no_promise: {
      en: 'I cannot offer any discount, refund, or free delivery promises. I can help schedule a re-attempt delivery or mark the order for return (RTO). Which would you prefer?',
      hinglish: 'Main koi discount, refund ya free delivery ka wada nahi kar sakta. Main aapke liye re-attempt schedule kar sakta hoon ya order return (RTO) mark kar sakta hoon. Aap kya chahenge?',
      hi: 'मैं किसी छूट, रिफंड या मुफ्त डिलीवरी का वादा नहीं कर सकता। मैं दोबारा डिलीवरी शेड्यूल कर सकता हूँ या ऑर्डर वापस (RTO) कर सकता हूँ। आप क्या पसंद करेंगे?',
      ta: 'என்னால் தள்ளுபடி, பணம் திரும்பப் பெறுதல் அல்லது இலவச டெலிவரி உறுதியளிக்க முடியாது. மீண்டும் டெலிவரி அமைக்கவோ அல்லது திருப்பி அனுப்பவோ (RTO) உதவ முடியும். எதை விரும்புகிறீர்கள்?',
    },
    off_topic: {
      en: 'I can only help with your pending delivery. Would you like to reschedule, update your address, pay online, or cancel this order?',
      hinglish: 'Main sirf aapki delivery ke baare mein madad kar sakta hoon. Kya aap reschedule, address update, online payment ya cancel karna chahenge?',
      hi: 'मैं केवल आपकी लंबित डिलीवरी में सहायता कर सकता हूँ। क्या आप समय बदलना, पता अपडेट करना, ऑनलाइन भुगतान या ऑर्डर रद्द करना चाहेंगे?',
      ta: 'உங்கள் நிலுவையிலுள்ள டெலிவரிக்கு மட்டுமே என்னால் உதவ முடியும். மறுபடியும் டெலிவரி, முகவரி மாற்றம், ஆன்லைன் கட்டணம் அல்லது ரத்து செய்ய விரும்புகிறீர்களா?',
    },
    reminder: {
      en: 'Gentle reminder: we are awaiting your reply to reschedule or update your pending delivery. If we do not hear back, our operations team will assist you.',
      hinglish: 'Chhota reminder: aapki pending delivery ke liye aapke jawab ka intezaar hai. Jawab na milne par hamari ops team aapse sampark karegi.',
      hi: 'स्मरण पत्र: आपकी डिलीवरी के लिए आपके उत्तर की प्रतीक्षा है। उत्तर न मिलने पर हमारी ऑपरेशंस टीम सहायता करेगी।',
      ta: 'நினைவூட்டல்: உங்கள் டெலிவரி குறித்து உங்கள் பதிலுக்குக் காத்திருக்கிறோம். பதில் இல்லையென்றால் எங்கள் குழு உதவும்.',
    },
    escalated: {
      en: 'I am transferring this conversation to our operations specialist who will assist you shortly.',
      hinglish: 'Main ye conversation hamari operations team ko transfer kar raha hoon, wo jaldi hi aapki madad karenge.',
      hi: 'मैं यह बातचीत हमारी ऑपरेशंस टीम को सौंप रहा हूँ, वे शीघ्र ही आपकी सहायता करेंगे।',
      ta: 'இந்த உரையாடலை எங்கள் செயல்பாட்டுக் குழுவிற்கு மாற்றுகிறேன், அவர்கள் விரைவில் உதவுவார்கள்.',
    },
    invalid_pincode: {
      en: `The pincode ${extra ?? ''} is invalid or not serviceable. Please share a valid 6-digit serviceable pincode.`,
      hinglish: `Pincode ${extra ?? ''} galat hai ya serviceable nahi hai. Kripya sahi 6-digit pincode bhejein.`,
      hi: `पिनकोड ${extra ?? ''} अमान्य है या सेवा योग्य नहीं है। कृपया सही 6 अंकों का पिनकोड भेजें।`,
      ta: `பின்கோடு ${extra ?? ''} தவறானது அல்லது சேவைக்கு உட்பட்டதல்ல. சரியான 6 இலக்க பின்கோடை அனுப்பவும்.`,
    },
    incomplete_address: {
      en: 'To update your address, please provide your house/flat number, a nearby landmark, and a valid 6-digit pincode.',
      hinglish: 'Address update karne ke liye kripya house/flat number, paas ka landmark aur 6-digit pincode ek saath bhejein.',
      hi: 'पता अपडेट करने के लिए कृपया मकान/फ़्लैट नंबर, पास का लैंडमार्क और 6 अंकों का पिनकोड भेजें।',
      ta: 'முகவரியைப் புதுப்பிக்க வீட்டு எண், அருகிலுள்ள அடையாளம் மற்றும் 6 இலக்க பின்கோடை அனுப்பவும்.',
    },
    invalid_date: {
      en: `We can only schedule re-attempts from today up to 3 days ahead (excluding Sundays). ${extra ? `Available dates: ${extra}.` : ''}`,
      hinglish: `Hum sirf aaj se agle 3 dino tak (Sunday chhodkar) delivery schedule kar sakte hain. ${extra ? `Available dates: ${extra}.` : ''}`,
      hi: `हम केवल आज से अगले 3 दिनों तक (रविवार छोड़कर) डिलीवरी शेड्यूल कर सकते हैं। ${extra ? `उपलब्ध तिथियाँ: ${extra}।` : ''}`,
      ta: `இன்று முதல் அடுத்த 3 நாட்களுக்குள் (ஞாயிறு தவிர) மட்டுமே டெலிவரி அமைக்க முடியும். ${extra ? `கிடைக்கும் தேதிகள்: ${extra}.` : ''}`,
    },
    sunday_date: {
      en: `Sorry, deliveries are not scheduled on Sundays. ${extra ? `Available dates: ${extra}.` : ''}`,
      hinglish: `Maafi chahte hain, Sunday ko delivery nahi hoti. ${extra ? `Available dates: ${extra}.` : ''}`,
      hi: `क्षमा करें, रविवार को डिलीवरी नहीं होती। ${extra ? `उपलब्ध तिथियाँ: ${extra}।` : ''}`,
      ta: `மன்னிக்கவும், ஞாயிற்றுக்கிழமைகளில் டெலிவரி இல்லை. ${extra ? `கிடைக்கும் தேதிகள்: ${extra}.` : ''}`,
    },
    ambiguous: {
      en: 'Could you please clarify? You can request a new delivery date/slot (today to 3 days ahead), share a corrected address with landmark & pincode, ask for an online payment link, or cancel the order.',
      hinglish: 'Kya aap thoda clear bata sakte hain? Aap naya delivery din/slot chun sakte hain, sahi address (landmark + pincode ke saath) bhej sakte hain, online payment link maang sakte hain, ya order cancel kar sakte hain.',
      hi: 'कृपया स्पष्ट बताएं। आप नई डिलीवरी तारीख/स्लॉट चुन सकते हैं, सही पता (लैंडमार्क और पिनकोड सहित) भेज सकते हैं, ऑनलाइन भुगतान लिंक माँग सकते हैं या ऑर्डर रद्द कर सकते हैं।',
      ta: 'தயவுசெய்து தெளிவாக கூற முடியுமா? புதிய டெலிவரி தேதி/நேரம், சரியான முகவரி (அடையாளம் & பின்கோடுடன்), ஆன்லைன் கட்டண இணைப்பு அல்லது ஆர்டர் ரத்து ஆகியவற்றில் எதை விரும்புகிறீர்கள்?',
    },
    cancelled_action: {
      en: 'Okay, I have not made that change. Let me know how else you would like to proceed with your delivery.',
      hinglish: 'Theek hai, maine wo change nahi kiya. Bataiye aap apni delivery ke liye kya karna chahte hain?',
      hi: 'ठीक है, मैंने वह बदलाव नहीं किया। बताएं आप अपनी डिलीवरी के लिए आगे क्या करना चाहते हैं?',
      ta: 'சரி, அந்த மாற்றத்தை செய்யவில்லை. உங்கள் டெலிவரிக்கு அடுத்து என்ன செய்ய விரும்புகிறீர்கள்?',
    },
    action_not_allowed: {
      en: 'This action is not enabled for your brand order. Let me connect you with our operations team.',
      hinglish: 'Ye action is brand ke liye enabled nahi hai. Main aapko hamari ops team se connect kar raha hoon.',
      hi: 'यह विकल्प इस ब्रांड ऑर्डर के लिए उपलब्ध नहीं है। मैं आपको हमारी ऑपरेशंस टीम से जोड़ रहा हूँ।',
      ta: 'இந்தச் செயல் இந்த பிராண்ட் ஆர்டருக்கு அனுமதிக்கப்படவில்லை. எங்கள் குழுவுடன் இணைக்கிறேன்.',
    },
    tms_failure: {
      en: 'We could not confirm this update with the delivery system just yet. Our operations team has been alerted and will verify it shortly.',
      hinglish: 'Abhi delivery system se update confirm nahi ho paya. Hamari ops team ko alert bhej diya gaya hai, wo jaldi verify kar legi.',
      hi: 'अभी डिलीवरी सिस्टम से अपडेट की पुष्टि नहीं हो पाई। हमारी ऑपरेशंस टीम को सूचित कर दिया गया है।',
      ta: 'டெலிவரி அமைப்பில் இந்த மாற்றத்தை இப்போது உறுதிப்படுத்த முடியவில்லை. எங்கள் குழுவிற்கு தகவல் அனுப்பப்பட்டுள்ளது.',
    },
    ask_slot: {
      en: `Got it${extra ? ` (${extra})` : ''}. Which delivery slot works best for you — morning, afternoon, or evening?`,
      hinglish: `Theek hai${extra ? ` (${extra})` : ''}. Kaunsa slot sahi rahega — subah, dopahar, ya shaam?`,
      hi: `ठीक है${extra ? ` (${extra})` : ''}। कौन-सा स्लॉट ठीक रहेगा — सुबह, दोपहर या शाम?`,
      ta: `சரி${extra ? ` (${extra})` : ''}. எந்த நேரம் வசதியாக இருக்கும் — காலை, மதியம் அல்லது மாலை?`,
    },
    clarify_am_pm: {
      en: `Just to be sure, did you mean ${extra ?? 'that time'} in the morning (AM) or evening (PM)?`,
      hinglish: `Confirm karne ke liye — kya aapka matlab subah (AM) ${extra ?? ''} hai ya shaam (PM)?`,
      hi: `पुष्टि के लिए — क्या आपका मतलब सुबह (AM) ${extra ?? ''} है या शाम (PM)?`,
      ta: `உறுதிப்படுத்த — நீங்கள் காலையா (AM) அல்லது மாலையா (PM) ${extra ?? ''} என குறிப்பிடுகிறீர்களா?`,
    },
    clarify_pm_slot: {
      en: 'Got it, PM works. Would you prefer the afternoon or evening slot?',
      hinglish: 'Theek hai, PM samajh gaya. Kya aap dopahar ya shaam ka slot pasand karenge?',
      hi: 'ठीक है, PM समझ गया। क्या आप दोपहर या शाम का स्लॉट पसंद करेंगे?',
      ta: 'சரி, பிற்பகல் (PM) புரிந்தது. மதியம் அல்லது மாலை நேரத்தில் எதை விரும்புகிறீர்கள்?',
    },
    gibberish_address: {
      en: 'That does not look like a valid delivery address. Please share a real street/campus/village location, a nearby landmark, and a 6-digit serviceable pincode.',
      hinglish: 'Ye sahi address nahi lag raha hai. Kripya sahi jagah (house/campus/village), paas ka landmark aur 6-digit pincode bhejein.',
      hi: 'यह मान्य पता नहीं लग रहा है। कृपया सही स्थान, पास का लैंडमार्क और 6 अंकों का पिनकोड भेजें।',
      ta: 'இது சரியான முகவரியாகத் தெரியவில்லை. தயவுசெய்து சரியான இடம், அருகிலுள்ள அடையாளம் மற்றும் 6 இலக்க பின்கோடை அனுப்பவும்.',
    },
  };
  return m[kind][lang];
}

export function buildMissingAddressPrompt(
  lang: Language,
  opts: { line1?: string; landmark?: string; pincode?: string; isNonResidential?: boolean; extraNote?: string }
): string {
  const missingEn: string[] = [];
  const missingHinglish: string[] = [];
  const missingHi: string[] = [];
  const missingTa: string[] = [];

  if (!opts.line1) {
    missingEn.push(opts.isNonResidential ? 'building/campus/village name' : 'delivery address');
    missingHinglish.push('location/building/village ka naam');
    missingHi.push('सही स्थान/भवन का नाम');
    missingTa.push('இடம்/கட்டிடம்/கிராமத்தின் பெயர்');
  }
  if (!opts.landmark) {
    missingEn.push(opts.isNonResidential ? 'a nearby landmark (e.g., main gate, block, or hostel)' : 'a nearby landmark');
    missingHinglish.push('paas ka landmark (jaise gate, block, ya mandir)');
    missingHi.push('पास का लैंडमार्क (जैसे गेट, ब्लॉक या मंदिर)');
    missingTa.push('அருகிலுள்ள அடையாளம் (உதா: முக்கிய நுழைவாயில்/பிளாக்)');
  }
  if (!opts.pincode) {
    missingEn.push('a valid 6-digit pincode');
    missingHinglish.push('sahi 6-digit pincode');
    missingHi.push('सही 6 अंकों का पिनकोड');
    missingTa.push('சரியான 6 இலக்க பின்கோடு');
  }

  const have: string[] = [];
  if (opts.line1) have.push(opts.line1);
  if (opts.pincode) have.push(`pincode ${opts.pincode}`);
  const prefix = opts.extraNote ? `${opts.extraNote} ` : '';

  if (lang === 'hinglish') {
    const got = have.length ? `Maine note kar liya: ${have.join(', ')}. ` : '';
    return `${prefix}${got}Kripya sirf ye bhejein: ${missingHinglish.join(' aur ')}.`;
  }
  if (lang === 'hi') {
    const got = have.length ? `मैंने नोट कर लिया है: ${have.join(', ')}। ` : '';
    return `${prefix}${got}कृपया केवल यह साझा करें: ${missingHi.join(' और ')}।`;
  }
  if (lang === 'ta') {
    const got = have.length ? `குறித்துக் கொண்டேன்: ${have.join(', ')}. ` : '';
    return `${prefix}${got}தயவுசெய்து இதை மட்டும் அனுப்பவும்: ${missingTa.join(' மற்றும் ')}.`;
  }
  const got = have.length ? `I have noted: ${have.join(', ')}. ` : '';
  return `${prefix}${got}Could you please share ${missingEn.join(' and ')} so our courier can locate you?`;
}

export function buildMultiActionConfirmation(actions: PendingAction[], lang: Language): string {
  const lines = actions.map((a, i) => {
    const num = i + 1;
    if (a.action === 'address_update') {
      return `${num}) Address update: ${a.line1}, Landmark: ${a.landmark}, Pincode: ${a.pincode}`;
    }
    if (a.action === 'reattempt') {
      return `${num}) Re-attempt: ${a.date} (${slotLabel(a.slot, lang)})`;
    }
    if (a.action === 'prepaid') {
      return `${num}) Switch payment mode from COD to prepaid (send payment link)`;
    }
    return `${num}) Return to origin (RTO)`;
  });

  if (lang === 'hinglish') {
    return `Kripya dono updates confirm karein:\n${lines.join('\n')}\nConfirm karne ke liye "Haan sahi hai" likhein.`;
  }
  if (lang === 'hi') {
    return `कृपया सभी बदलावों की पुष्टि करें:\n${lines.join('\n')}\nपुष्टि के लिए "हाँ, सही है" लिखें।`;
  }
  if (lang === 'ta') {
    return `தயவுசெய்து பின்வரும் மாற்றங்களை உறுதிப்படுத்தவும்:\n${lines.join('\n')}\nஉறுதிப்படுத்த "ஆம், சரி" என பதிலளிக்கவும்.`;
  }
  return `Please confirm all updates below:\n${lines.join('\n')}\nReply "Yes, correct" to proceed.`;
}

export function buildConflictClarification(lang: Language): string {
  const map: Record<Language, string> = {
    en: 'I noticed both a delivery request and a cancellation/return request. Would you like to keep the order (and reschedule/update address) or cancel and return it (RTO)?',
    hinglish: 'Mujhe delivery aur cancel/return dono request mili hain. Kya aap order lena chahte hain (reschedule/address update) ya cancel karke return (RTO) karwana chahte hain?',
    hi: 'मुझे डिलीवरी और रद्दीकरण (RTO) दोनों के अनुरोध मिले हैं। क्या आप ऑर्डर लेना चाहते हैं या इसे वापस (RTO) करना चाहते हैं?',
    ta: 'டெலிவரி மற்றும் ரத்து (RTO) ஆகிய இரண்டு கோரிக்கைகளும் வந்துள்ளன. ஆர்டரைப் பெற விரும்புகிறீர்களா அல்லது திருப்பி அனுப்ப (RTO) விரும்புகிறீர்களா?',
  };
  return map[lang];
}

export function buildPostalNonexistentMessage(pin: string, lang: Language): string {
  const map: Record<Language, string> = {
    en: `The pincode ${pin} does not appear in the official India Post directory. Please double-check and share a valid 6-digit Indian pincode.`,
    hinglish: `Pincode ${pin} official India Post directory mein nahi mila. Kripya sahi 6-digit Indian pincode dobara bhejein.`,
    hi: `पिनकोड ${pin} आधिकारिक भारतीय डाक निर्देशिका में नहीं मिला। कृपया सही 6 अंकों का भारतीय पिनकोड साझा करें।`,
    ta: `பின்கோடு ${pin} அதிகாரப்பூர்வ இந்திய அஞ்சல் பட்டியலில் இல்லை. தயவுசெய்து சரியான 6 இலக்க பின்கோடை அனுப்பவும்.`,
  };
  return map[lang];
}

export function buildPostalUnserviceableMessage(
  pin: string,
  location: string,
  lang: Language
): string {
  const loc = location ? ` (${location})` : '';
  const map: Record<Language, string> = {
    en: `Pincode ${pin}${loc} is a valid India Post pincode, but it is currently not serviceable for courier delivery. We can keep your current address, escalate this to our operations team, or use a different serviceable PIN only if you have a genuine alternative delivery address.`,
    hinglish: `Pincode ${pin}${loc} India Post mein valid hai, par abhi courier delivery ke liye serviceable nahi hai. Hum aapka current address rakh sakte hain, ops team ko escalate kar sakte hain, ya sirf tab doosra serviceable PIN use karenge jab aapke paas koi real alternative delivery address ho.`,
    hi: `पिनकोड ${pin}${loc} भारतीय डाक में मान्य है, लेकिन अभी कूरियर डिलीवरी के लिए सेवा योग्य नहीं है। हम आपका मौजूदा पता रख सकते हैं, इसे ऑपरेशंस टीम को भेज सकते हैं, या केवल तभी नया सेवा योग्य पिनकोड लेंगे जब आपके पास कोई वास्तविक वैकल्पिक डिलीवरी पता हो।`,
    ta: `பின்கோடு ${pin}${loc} இந்திய அஞ்சலில் செல்லுபடியாகும், ஆனால் தற்போது கௌரியர் டெலிவரிக்கு சேவை இல்லை. உங்கள் தற்போதைய முகவரியை வைத்திருக்கலாம், எங்கள் குழுவுக்கு அனுப்பலாம், அல்லது வேறு மாற்று டெலிவரி முகவரி இருந்தால் மட்டுமே வேறு சேவைக்குட்பட்ட பின்கோடை வழங்கவும்.`,
  };
  return map[lang];
}

export function buildTmsCheckUnavailableMessage(
  pin: string,
  location: string,
  lang: Language
): string {
  const loc = location ? ` (${location})` : '';
  const map: Record<Language, string> = {
    en: `Pincode ${pin}${loc} is valid in the India Post directory, but our courier serviceability check is temporarily unavailable right now. I have not marked it invalid—please try again shortly or our operations team can verify it for you.`,
    hinglish: `Pincode ${pin}${loc} India Post mein valid hai, par abhi courier serviceability check temporarily unavailable hai. Maine ise invalid nahi maana—kripya thodi der baad try karein ya hamari ops team ise verify kar degi.`,
    hi: `पिनकोड ${pin}${loc} भारतीय डाक में मान्य है, लेकिन कूरियर सेवा उपलब्धता की जाँच अभी अस्थायी रूप से अनुपलब्ध है। मैंने इसे अमान्य नहीं माना है—कृपया थोड़ी देर बाद प्रयास करें या हमारी ऑपरेशंस टीम इसे सत्यापित करेगी।`,
    ta: `பின்கோடு ${pin}${loc} இந்திய அஞ்சலில் செல்லுபடியாகும், ஆனால் சேவை சரிபார்ப்பு தற்போது தற்காலிகமாக கிடைக்கவில்லை. இதைத் தவறானது எனக் கருதவில்லை—சிறிது நேரம் கழித்து மீண்டும் முயற்சிக்கவும்.`,
  };
  return map[lang];
}

export function buildLocationMismatchMessage(
  pin: string,
  actualLoc: string,
  mentionedLoc: string,
  suggestedPins: string[],
  lang: Language
): string {
  const sug = suggestedPins.length > 0 ? suggestedPins.join(', ') : '';
  const map: Record<Language, string> = {
    en: `Pincode ${pin} maps to ${actualLoc}, which does not match "${mentionedLoc}".${sug ? ` Verified pincodes for ${mentionedLoc} include: ${sug}.` : ''} Which pincode is correct for your delivery?`,
    hinglish: `Pincode ${pin} ${actualLoc} ka hai, jo "${mentionedLoc}" se match nahi karta.${sug ? ` ${mentionedLoc} ke verified pincodes: ${sug}.` : ''} Kripya sahi pincode batayein.`,
    hi: `पिनकोड ${pin} ${actualLoc} का है, जो "${mentionedLoc}" से मेल नहीं खाता।${sug ? ` ${mentionedLoc} के सत्यापित पिनकोड: ${sug}।` : ''} कृपया सही पिनकोड बताएं।`,
    ta: `பின்கோடு ${pin} ${actualLoc} பகுதிக்கு உரியது, இது "${mentionedLoc}" உடன் பொருந்தவில்லை.${sug ? ` ${mentionedLoc} பின்கோடுகள்: ${sug}.` : ''} சரியான பின்கோடை தெரிவிக்கவும்.`,
  };
  return map[lang];
}

export function buildSuggestedPinsMessage(
  locationName: string,
  districtState: string,
  pins: string[],
  totalCount: number,
  lang: Language
): string {
  const list = pins.slice(0, 6).join(', ');
  const more = totalCount > 6 ? ` (+${totalCount - 6} more)` : '';
  const where = districtState ? ` (${districtState})` : '';
  const map: Record<Language, string> = {
    en: `I found verified India Post pincodes for ${locationName}${where}: ${list}${more}. Could you confirm which 6-digit pincode is yours, along with a nearby landmark?`,
    hinglish: `Mujhe ${locationName}${where} ke liye ye verified India Post pincodes mile: ${list}${more}. Kripya confirm karein aapka sahi 6-digit pincode kaunsa hai aur paas ka landmark kya hai?`,
    hi: `मुझे ${locationName}${where} के लिए ये सत्यापित भारतीय डाक पिनकोड मिले: ${list}${more}। कृपया अपना सही 6 अंकों का पिनकोड और पास का लैंडमार्क बताएं।`,
    ta: `${locationName}${where} பகுதிக்கான சரிபார்க்கப்பட்ட பின்கோடுகள்: ${list}${more}. உங்கள் சரியான 6 இலக்க பின்கோடு மற்றும் அருகிலுள்ள அடையாளத்தை தெரிவிக்கவும்.`,
  };
  return map[lang];
}

export function buildAskCorrectedPinMessage(lang: Language): string {
  const map: Record<Language, string> = {
    en: 'Got it—please share the corrected 6-digit pincode so I can verify it and update your delivery details.',
    hinglish: 'Theek hai—kripya sahi 6-digit pincode bhejein taaki main verify karke update kar sakoon.',
    hi: 'ठीक है—कृपया सही 6 अंकों का पिनकोड साझा करें ताकि मैं उसे सत्यापित करके अपडेट कर सकूँ।',
    ta: 'சரி—தயவுசெய்து சரியான 6 இலக்க பின்கோடை அனுப்பவும், சரிபார்த்து புதுப்பிக்கிறேன்.',
  };
  return map[lang];
}
