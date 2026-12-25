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
    | 'tms_failure',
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
  };
  return m[kind][lang];
}
