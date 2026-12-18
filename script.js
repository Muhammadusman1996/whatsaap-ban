// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyALx2eTlt4Q1Bf_HNDKXo1kCOd5EB8GQPI",
  authDomain: "whatsaap-ban.firebaseapp.com",
  projectId: "whatsaap-ban",
  storageBucket: "whatsaap-ban.firebasestorage.app",
  messagingSenderId: "670257540903",
  appId: "1:670257540903:web:6bcd1cd71e7e4b34a78302",
  measurementId: "G-D4ZEEDJFWW"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const analytics = getAnalytics(app);
import { auth, db, storage } from "./firebase-config.js";

import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js";

import {
  doc,
  setDoc,
  getDoc,
  collection,
  addDoc,
  query,
  where,
  getDocs,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";

import {
  ref,
  uploadBytes,
  getDownloadURL
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-storage.js";

const $ = id => document.getElementById(id);

let currentUser = null;
let selectedService = "";
let selectedPrice = 0;

function showPage(page) {
  ["register", "login", "dashboard"].forEach(id => {
    $(id)?.classList.add("hidden");
  });
  $(page)?.classList.remove("hidden");
}

async function register() {
  const name = $("regName").value.trim();
  const phone = $("regPhone").value.trim();
  const password = $("regPass").value;

  if (!name || !/^03\d{9}$/.test(phone) || password.length < 6) {
    alert("Enter a valid name, Pakistani mobile number and password.");
    return;
  }

  const email = phone + "@whatsappcyber.local";

  try {
    const result = await createUserWithEmailAndPassword(
      auth, email, password
    );

    await setDoc(doc(db, "customers", result.user.uid), {
      name,
      phone,
      email,
      createdAt: serverTimestamp()
    });

    alert("Account created successfully.");
    showPage("dashboard");
  } catch (error) {
    alert(error.message);
  }
}

async function login() {
  const phone = $("loginPhone").value.trim();
  const password = $("loginPass").value;

  if (!/^03\d{9}$/.test(phone) || !password) {
    alert("Enter your mobile number and password.");
    return;
  }

  const email = phone + "@whatsappcyber.local";

  try {
    await signInWithEmailAndPassword(auth, email, password);
  } catch (error) {
    alert("Login failed: " + error.message);
  }
}

onAuthStateChanged(auth, async user => {
  currentUser = user;

  if (!user) {
    showPage("register");
    return;
  }

  const profile = await getDoc(doc(db, "customers", user.uid));

  if (!profile.exists()) {
    alert("Customer profile not found.");
    await signOut(auth);
    return;
  }

  $("welcomeName").textContent = profile.data().name;
  showPage("dashboard");
  await loadHistory();
});

async function logout() {
  await signOut(auth);
  showPage("login");
}

function openOrder(service, price) {
  selectedService = service;
  selectedPrice = price;

  $("orderTitle").textContent = service + " REQUEST";
  $("orderPrice").textContent = "Rs. " + price;
  $("orderPanel").classList.remove("hidden");

  $("paymentDetails").classList.add("hidden");
  $("transactionFields").classList.add("hidden");

  $("orderPanel").scrollIntoView({ behavior: "smooth" });
}

function togglePayment() {
  $("paymentDetails").classList.remove("hidden");
  $("transactionFields").classList.remove("hidden");
}

async function copyPayment() {
  try {
    await navigator.clipboard.writeText("03216720399");
    alert("JazzCash number copied.");
  } catch {
    alert("JazzCash Number: 03216720399");
  }
}

async function submitRequest() {
  if (!currentUser) {
    alert("Please login first.");
    return;
  }

  const number = $("waNumber").value.trim();
  const transaction = $("transactionId").value.trim();
  const file = $("paymentPhoto").files[0];

  if (!/^03\d{9}$/.test(number)) {
    alert("Enter a valid Pakistani WhatsApp number.");
    return;
  }

  if ($("paymentDetails").classList.contains("hidden")) {
    alert("Please press ADD PAYMENT first.");
    return;
  }

  if (!transaction) {
    alert("Enter payment transaction ID.");
    return;
  }

  try {
    let screenshotURL = "";

    if (file) {
      if (file.size > 2 * 1024 * 1024) {
        alert("Screenshot must be smaller than 2 MB.");
        return;
      }

      const fileRef = ref(
        storage,
        "payment-screenshots/" +
        currentUser.uid + "/" + Date.now() + "-" + file.name
      );

      const uploaded = await uploadBytes(fileRef, file);
      screenshotURL = await getDownloadURL(uploaded.ref);
    }

    await addDoc(collection(db, "requests"), {
      customerId: currentUser.uid,
      service: selectedService,
      price: selectedPrice,
      whatsappNumber: number,
      transactionID: transaction,
      screenshotURL,
      status: "Pending",
      createdAt: serverTimestamp()
    });

    alert("Request submitted successfully.");
    $("waNumber").value = "";
    $("transactionId").value = "";
    $("paymentPhoto").value = "";
    $("orderPanel").classList.add("hidden");

    await loadHistory();

  } catch (error) {
    alert("Request error: " + error.message);
  }
}

async function loadHistory() {
  if (!currentUser) return;

  const q = query(
    collection(db, "requests"),
    where("customerId", "==", currentUser.uid)
  );

  const snapshot = await getDocs(q);
  const box = $("history");

  if (snapshot.empty) {
    box.textContent = "No requests submitted yet.";
    return;
  }

  box.innerHTML = "";

  snapshot.forEach(item => {
    const r = item.data();

    const card = document.createElement("div");
    card.className = "request";

    const title = document.createElement("strong");
    title.textContent = r.service + " REQUEST";

    const details = document.createElement("p");
    details.textContent =
      "Number: " + r.whatsappNumber +
      " | Price: Rs. " + r.price +
      " | Transaction: " + r.transactionID;

    const status = document.createElement("p");
    status.textContent = "Status: " + r.status;

    card.append(title, details, status);
    box.appendChild(card);
  });
}

window.register = register;
window.login = login;
window.logout = logout;
window.openOrder = openOrder;
window.togglePayment = togglePayment;
window.copyPayment = copyPayment;
window.submitRequest = submitRequest;
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js');
}
