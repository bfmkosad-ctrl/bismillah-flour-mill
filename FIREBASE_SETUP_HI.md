# फ्री Firebase लाइव ट्रैकिंग सेटअप गाइड (5 मिनट में)

यह सेटअप **₹0 (फ्री Spark प्लान)** पर चलता है और आपकी **બિસ્મિલ્લાહ ફ્લોર મિલ** ऐप में असली ऑनलाइन लाइव ट्रैकिंग चालू कर देता है — ताकि कस्टमर अपने घर से अपने मोबाइल पर लाइव स्टेटस देख सकें और आपका प्राइवेट डेटा (मोबाइल नंबर, पता, उधार खाता) पूरी तरह सुरक्षित रहे।

---

### स्टेप 1: फ्री Firebase प्रोजेक्ट बनाएं
1. [console.firebase.google.com](https://console.firebase.google.com/) खोलें और अपने Google (Gmail) अकाउंट से साइन-इन करें।
2. **Create a project / Add project** दबाएं → नाम रखें `bismillah-flour-mill` → Google Analytics बंद (Disable) करके **Create project** कर दें।

### स्टेप 2: Web App रजिस्टर करें और Config कॉपी करें
1. प्रोजेक्ट खुलने पर `</>` (Web) आइकन दबाएं।
2. App nickname लिखें `Bismillah Web App` → **Register app**।
3. स्क्रीन पर दिखने वाला `firebaseConfig = { apiKey: "...", ... }` पूरा कॉपी कर लें।

### स्टेप 3: Firestore Database चालू करें
1. बाईं तरफ **Build → Firestore Database → Create database**।
2. Location में **`asia-south1 (Mumbai)`** या पास की लोकेशन चुनें → **Start in production mode** → **Create**।
3. फिर **Rules** टैब में जाकर इस प्रोजेक्ट की `firestore.rules` फ़ाइल का पूरा कोड पेस्ट करें और **Publish** दबा दें।
   *(और ज़्यादा सुरक्षा के लिए `isAdmin()` में अपना Gmail लिख सकते हैं।)*

### स्टेप 4: दुकानदार लॉगिन (Email/Password Auth) चालू करें
1. बाईं तरफ **Build → Authentication → Get started**।
2. **Sign-in method** → **Email/Password** → **Enable** → **Save**।
3. **Users** टैब → **Add user** → अपना एडमिन **Email** और मज़बूत **Password** बनाएं। *(इसी से आप ऐप के `દુકાનદાર પેનલ` में लॉगिन करेंगे!)*
4. **Settings → Authorized domains** में जाकर **`bfmkosad-ctrl.github.io`** जोड़ दें।

### स्टेप 5: Config मुझे चैट में भेज दें (या `firebase-config.js` में डाल दें)
- कॉपी किया हुआ `firebaseConfig = { ... }` (और अगर चाहें तो सिर्फ़ अपना एडमिन Email — **पासवर्ड नहीं भेजना!**) चैट में भेज दें।
- मैं उसे `firebase-config.js` में डालकर GitHub Pages पर अपडेट कर दूँगा।
- उसके बाद:
  - **दुकानदार लिंक:** `https://bfmkosad-ctrl.github.io/bismillah-flour-mill/` (लॉगिन करके बिल व स्टेटस बदलें)
  - **कस्टमर लाइव ट्रैकिंग लिंक:** `https://bfmkosad-ctrl.github.io/bismillah-flour-mill/?mode=customer` (बिना लॉगिन के लाइव दिखेगा!)
