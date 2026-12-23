/**
 * Drafts that describe what the code actually does. The owner must read them,
 * have them checked, and set VITE_CONTACT_EMAIL before publishing: Google Play
 * requires a privacy policy with a working contact.
 * Keep in step with docs/SECURITY.md and docs/PLAY_STORE.md.
 */
export interface LegalDocument {
  title: string;
  updated: string;
  sections: { heading: string; body: string[] }[];
}

const CONTACT = import.meta.env.VITE_CONTACT_EMAIL || "the developer contact on the app's Google Play page";

export const PRIVACY: LegalDocument = {
  title: "Privacy Policy",
  updated: "19 December 2026",
  sections: [
    {
      heading: "What Wake Up Ram stores",
      body: [
        "Your email address, a scrambled (hashed) form of your password, and the profile details you enter: name, language, theme and timezone.",
        "What you record: goals, tasks, habits, countdowns, meals, water, sleep, workouts, moods, cravings and triggers, income, expenses, budgets and savings goals.",
        "Which insight Ram showed you on which day, and whether you found it helpful, so he chooses better ones.",
        "Your conversations with Ram, including the text of voice calls, the memories Ram keeps from them, and predictions made from your own logs.",
        "Voice settings, and a history of what Ram did (for example “opened an app, done”) without your words, the person or the message. You can turn it off or clear it. It expires after 30 days.",
        "A short security log: sign-ins, password changes and similar events, with the time and IP address.",
      ],
    },
    {
      heading: "Who else processes it",
      body: [
        "Groq generates Ram's replies. It receives your message, recent messages from that conversation and relevant memories.",
        "Ram's spoken voice is made by a text-to-speech provider: Google, Sarvam, ElevenLabs or Groq, depending on how this service is set up. It receives the text being spoken, which can include a contact's name or a message you asked Ram to read back.",
        "Speech recognition is done by your phone's or browser's own speech service, which may send audio to its provider, usually Google. If you turn on online speech recognition, the recording of each command goes through our server to Groq instead. We don't keep it.",
        "Commands your phone can't understand by itself are sent as text to Groq. Weather requests send the name of the city to Open-Meteo.",
        "Hosting, database and email delivery companies store or carry data for us. We don't sell your data or use it for advertising.",
      ],
    },
    {
      heading: "What stays on your phone",
      body: [
        "Call recordings are optional, off by default and saved only on your phone. The app never uploads them. Only the file name and length are stored with the call.",
        "If you set up your voice, the app makes a voice profile: numbers that describe how you sound. It is encrypted and stays on your phone. The recordings made during setup are never saved. To notice a recording of you being played back, the app also keeps an encrypted loudness pattern of your last 40 voice commands. It can't be turned back into speech. Deleting the profile in Voice settings, or your account, deletes both.",
        "What you call people and apps (“Mummy”, “songs”) stays on your phone. If you turn on the copy in Voice settings, those names, and the contact or app name they stand for, are stored with your account to restore on a new phone. Phone numbers never are. Turning it off erases the copy.",
        "“Hey Ram” is recognised on the phone. Until you say it, nothing you say is recorded or sent.",
        "Your contacts are read on the phone to find the person you name. The list is never uploaded.",
        "Home-screen widgets keep a copy of what they show. It is erased when you sign out.",
      ],
    },
    {
      heading: "Permissions",
      body: [
        "Microphone: when you tap to talk, during a voice call you start, and all the time while you have “Hey Ram” turned on, which always shows a notification with a Stop button. Notifications: reminders and listening status. Contacts, phone calls and display over other apps: only for the voice commands that need them. All are optional and can be withdrawn in Android Settings.",
      ],
    },
    {
      heading: "How long we keep it, and deleting it",
      body: [
        "Your data is kept until you delete it or your account. Delete your account in Settings, or on the Delete account page without the app. Deletion is immediate and permanent.",
        "Security log entries remain with your identity and IP address removed. Copies in database backups disappear as those backups expire.",
      ],
    },
    {
      heading: "Not medical or financial advice",
      body: [
        "Wake Up Ram doesn't diagnose, treat or give professional advice. If you are in danger or thinking about harming yourself, contact local emergency services.",
      ],
    },
    { heading: "Contact", body: [`Questions or requests about your data: ${CONTACT}.`] },
  ],
};

export const TERMS: LegalDocument = {
  title: "Terms of Use",
  updated: "19 December 2026",
  sections: [
    {
      heading: "What this is",
      body: [
        "Wake Up Ram is a personal companion and tracking tool. Ram's replies are written by an AI. They can be wrong, and you can report a reply from the conversation.",
        "It isn't a doctor, therapist, lawyer or financial adviser. Check important decisions with a qualified person.",
      ],
    },
    {
      heading: "Your account",
      body: [
        "Keep your password private and your email address current. You're responsible for what happens in your account.",
        "Your entries and conversations stay yours. You allow us to store and process them to run the app for you.",
      ],
    },
    {
      heading: "Fair use",
      body: [
        "Don't use the app to break the law, harm anyone, access other people's data or disrupt the service.",
        "Recording calls: only your own microphone is recorded. Follow the law where you live if other people can be heard.",
      ],
    },
    {
      heading: "The service",
      body: [
        "The app is provided as it is. Features can change, and it can be unavailable at times. You can stop using it and delete your account whenever you like.",
      ],
    },
    { heading: "Contact", body: [`${CONTACT}.`] },
  ],
};
