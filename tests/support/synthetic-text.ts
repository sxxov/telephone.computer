// Synthetic WhatsApp-style message text for load tests: English, Chinese,
// Malay and code-switched (Malaysian) chatter with plans, dates, places and
// travel. Every value is invented; nothing here comes from a real chat.

export type Language = "en" | "zh" | "ms" | "mixed";
export type Intent =
  | "greet"
  | "plan"
  | "confirm"
  | "fact"
  | "question"
  | "reaction"
  | "chatter"
  | "link"
  | "travel";
type Random = () => number;
type Slots = {
  name: string;
  place: string;
  food: string;
  city: string;
  day: string;
  time: string;
  date: string;
  thing: string;
  event: string;
  number: string;
};

const NAMES = [
  "Aisyah",
  "Wei Ling",
  "Kumar",
  "Jason",
  "Mei Mei",
  "Farid",
  "Siti",
  "Hui Min",
  "Raj",
  "Daniel",
  "Nurul",
  "Ah Seng",
];
const PLACES = [
  "Jalan Alor",
  "Mid Valley",
  "SS2 mamak",
  "Bangsar",
  "Pavilion",
  "Taman Tun",
  "Section 17",
  "Petaling Street",
];
const FOODS = [
  "nasi lemak",
  "char kway teow",
  "roti canai",
  "bak kut teh",
  "laksa",
  "dim sum",
];
export const TRAVEL_CITIES = [
  "London",
  "Tokyo",
  "Melbourne",
  "Los Angeles",
  "Taipei",
];
const THINGS = ["parcel", "invoice", "tickets", "keys", "slides", "receipt"];
const EVENTS = ["meeting", "wedding", "class", "futsal", "makan", "briefing"];
const EN_DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const ZH_DAYS = [
  "星期天",
  "星期一",
  "星期二",
  "星期三",
  "星期四",
  "星期五",
  "星期六",
];
const MS_DAYS = [
  "Ahad",
  "Isnin",
  "Selasa",
  "Rabu",
  "Khamis",
  "Jumaat",
  "Sabtu",
];
const EN_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const MS_MONTHS = [
  "Jan",
  "Feb",
  "Mac",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Ogos",
  "Sep",
  "Okt",
  "Nov",
  "Dis",
];

const BANKS: Readonly<
  Record<Language, Readonly<Record<Intent, readonly string[]>>>
> = {
  en: {
    greet: ["Morning {name}!", "Hey, you free later?", "Hi all 👋"],
    plan: [
      "Dinner at {place} on {day} at {time}?",
      "Let's meet at {place} {day} {time}, ok?",
      "Shall we do {food} at {place} this {day}?",
    ],
    confirm: ["ok sure", "Sounds good 👍", "can", "Noted, thanks!"],
    fact: [
      "My flight to {city} is on {date}",
      "{name}'s birthday is on {date}, don't forget",
      "The rent goes up to RM{number} from {date}",
      "I moved the {event} to {date}",
    ],
    question: [
      "Did you get the {thing}?",
      "What time is the {event} on {day}?",
      "Anyone know a good {food} place near {place}?",
    ],
    reaction: ["haha", "😂😂", "lol", "omg", "nice!", "👍"],
    chatter: [
      "Traffic at {place} is crazy today",
      "Just finished the {event}, so tired",
      "Craving {food} right now",
      "Sending the {thing} tonight",
    ],
    link: ["Check this https://example.com/{thing}-{number}"],
    travel: [
      "Just landed in {city}, it's {time} here",
      "In {city} till {date}",
    ],
  },
  zh: {
    greet: ["早安{name}！", "你等下有空吗？", "大家好"],
    plan: [
      "{day}{time}在{place}吃饭好吗？",
      "我们{day}去{place}吃{food}吧",
      "{day}{time}{place}见",
    ],
    confirm: ["好啊", "没问题", "可以", "收到，谢谢"],
    fact: [
      "我{date}飞去{city}",
      "{name}的生日是{date}，别忘了",
      "{date}开始房租涨到{number}令吉",
      "{event}改到{date}了",
    ],
    question: [
      "你拿到{thing}了吗？",
      "{day}的{event}几点开始？",
      "{place}附近哪里有好吃的{food}？",
    ],
    reaction: ["哈哈哈", "笑死", "😂", "真的假的", "好棒"],
    chatter: [
      "今天{place}好塞车",
      "刚开完{event}，好累",
      "好想吃{food}",
      "我今晚把{thing}发给你",
    ],
    link: ["看看这个 https://example.com/{thing}-{number}"],
    travel: ["刚到{city}，这里现在{time}", "我在{city}待到{date}"],
  },
  ms: {
    greet: [
      "Selamat pagi {name}!",
      "Hai, free tak nanti?",
      "Assalamualaikum semua",
    ],
    plan: [
      "Jom makan kat {place} {day} pukul {time}?",
      "Kita jumpa {place} hari {day} {time} ok?",
      "{day} ni nak makan {food} kat {place}?",
    ],
    confirm: ["Ok boleh", "Set!", "On", "Baik, terima kasih"],
    fact: [
      "Flight saya ke {city} pada {date}",
      "Hari jadi {name} pada {date}, jangan lupa",
      "Sewa naik ke RM{number} mulai {date}",
      "{event} dah tukar ke {date}",
    ],
    question: [
      "Dah dapat {thing}?",
      "{event} hari {day} pukul berapa?",
      "Ada tempat {food} sedap dekat {place}?",
    ],
    reaction: ["haha", "wkwkwk", "alamak", "best!", "😂"],
    chatter: [
      "Jalan kat {place} jem gila",
      "Baru habis {event}, penat",
      "Teringin {food}",
      "Malam ni saya hantar {thing}",
    ],
    link: ["Tengok ni https://example.com/{thing}-{number}"],
    travel: [
      "Baru sampai {city}, sini pukul {time}",
      "Saya di {city} sampai {date}",
    ],
  },
  mixed: {
    greet: [
      "Morning {name}, dah makan?",
      "Eh {name} free tak later?",
      "Hi guys, 早",
    ],
    plan: [
      "{day} {time} {place} makan, can or not?",
      "Jom {food} at {place} {day} lah",
      "{day}晚上{place} lepak? {time} ok?",
    ],
    confirm: ["ok can lah", "set la", "好 can", "on lor"],
    fact: [
      "My flight to {city} on {date} ah",
      "{name} birthday {date}, jangan lupa",
      "Rent naik to RM{number} from {date} 😭",
      "{event} postpone to {date} liao",
    ],
    question: [
      "Got the {thing} already or not?",
      "{event} {day} pukul berapa ah?",
      "Where got nice {food} near {place}?",
    ],
    reaction: ["haha", "walao", "alamak 😂", "siao", "best lah"],
    chatter: [
      "{place} jam teruk today",
      "Just habis {event}, penat gila",
      "Teringin {food} sia",
      "Tonight I send you the {thing} ok",
    ],
    link: ["Tengok this https://example.com/{thing}-{number}"],
    travel: [
      "Reached {city} liao, here {time} now",
      "I in {city} until {date} ya",
    ],
  },
};

function pick<T>(random: Random, items: readonly T[]): T {
  return items[Math.floor(random() * items.length)]!;
}

function timeOf(language: Language, hour: number, minute: number): string {
  const half = minute >= 30 ? 30 : 0;
  if (language === "zh")
    return `${hour > 12 ? "晚上" : "早上"}${hour % 12 || 12}点${half ? "半" : ""}`;
  if (language === "ms")
    return `${hour % 12 || 12}${half ? ".30" : ""} ${hour >= 19 ? "malam" : hour >= 12 ? "petang" : "pagi"}`;
  return `${hour % 12 || 12}${half ? ".30" : ""}${hour >= 12 ? "pm" : "am"}`;
}

function dateOf(language: Language, at: r<Date>): string {
  const day = at.getUTCDate();
  const month = at.getUTCMonth();
  if (language === "zh") return `${month + 1}月${day}日`;
  if (language === "ms") return `${day} ${MS_MONTHS[month]!}`;
  return `${day} ${EN_MONTHS[month]!}`;
}

function dayOf(language: Language, at: r<Date>): string {
  const index = at.getUTCDay();
  if (language === "zh") return ZH_DAYS[index]!;
  if (language === "ms") return MS_DAYS[index]!;
  return EN_DAYS[index]!;
}

/** Slot values for a message sent at `localAt` (the owner's local wall time as a UTC date). */
function slots(
  random: Random,
  language: Language,
  localAt: r<Date>,
  city: string,
): Slots {
  const ahead = new Date(
    localAt.getTime() + (1 + Math.floor(random() * 40)) * 86_400_000,
  );
  const dateLanguage = language === "mixed" ? "en" : language;
  return {
    name: pick(random, NAMES),
    place: pick(random, PLACES),
    food: pick(random, FOODS),
    city,
    day: dayOf(dateLanguage, ahead),
    time: timeOf(
      dateLanguage,
      8 + Math.floor(random() * 14),
      Math.floor(random() * 60),
    ),
    date: dateOf(dateLanguage, ahead),
    thing: pick(random, THINGS),
    event: pick(random, EVENTS),
    number: String(800 + Math.floor(random() * 3000)),
  };
}

const INTENTS: readonly (readonly [Intent, number])[] = [
  ["reaction", 15],
  ["confirm", 15],
  ["greet", 7],
  ["question", 15],
  ["plan", 12],
  ["fact", 10],
  ["chatter", 23],
  ["link", 3],
];

/** An everyday intent by weight; travel messages come from the owner's trips instead. */
export function pickIntent(random: Random): Intent {
  let roll = random() * 100;
  for (const [intent, weight] of INTENTS) {
    roll -= weight;
    if (roll < 0) return intent;
  }
  return "chatter";
}

/** One message's text: a template of the language and intent with invented slot values. */
export function composeText(
  random: Random,
  language: Language,
  intent: Intent,
  context: r<{ localAt: Date; city: string }>,
): string {
  const values = slots(random, language, context.localAt, context.city);
  const template = pick(random, BANKS[language][intent]);
  const text = template.replace(
    /\{(\w+)\}/g,
    (_, key: string) => values[key as keyof Slots],
  );
  if (intent !== "chatter" || random() > 0.25) return text;
  // About one chatter message in four runs on for a few sentences, as long messages do.
  const more = Array.from({ length: 1 + Math.floor(random() * 3) }, () =>
    pick(random, BANKS[language].chatter).replace(
      /\{(\w+)\}/g,
      (_, key: string) => values[key as keyof Slots],
    ),
  );
  return [text, ...more].join(language === "zh" ? "。" : ". ");
}

/** Mixed chats switch code message by message; single-language chats only sometimes. */
export function messageLanguage(random: Random, chat: Language): Language {
  const roll = random();
  if (chat === "mixed")
    return roll < 0.4 ? "mixed" : roll < 0.6 ? "en" : roll < 0.8 ? "ms" : "zh";
  if (roll < 0.9) return chat;
  return roll < 0.95 ? "mixed" : "en";
}

export const DISPLAY_NAMES = NAMES;
