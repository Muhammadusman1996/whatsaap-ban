import { initializeApp } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
const firebaseConfig = {
  apiKey: "AIzaSyALx2eTlt4Q1Bf_HNDKXo1kCOd5EB8GQPI",
  authDomain: "whatsaap-ban.firebaseapp.com",
  projectId: "whatsaap-ban",
  storageBucket: "whatsaap-ban.firebasestorage.app",
  messagingSenderId: "670257540903",
  appId: "1:670257540903:web:6bcd1cd71e7e4b34a78302",
  measurementId: "G-D4ZEEDJFWW"
};
const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
