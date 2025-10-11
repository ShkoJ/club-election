// app.js (module)
// Discount Code Generator using Firebase Firestore

// ====================================================================
// CRITICAL CORRECTION: YOUR FIREBASE CONFIGURATION EMBEDDED DIRECTLY
// This removes reliance on Canvas environment variables.
// ====================================================================
const firebaseConfig = {
  apiKey: "AIzaSyBt8cNvwctKSK-OOwjRfFJp4W-GFs5BDmA",
  authDomain: "code-generator-392c9.firebaseapp.com",
  projectId: "code-generator-392c9",
  storageBucket: "code-generator-392c9.firebasestorage.app",
  messagingSenderId: "790893292073",
  appId: "1:790893292073:web:c5ee0aa1e21b36284bca38",
  measurementId: "G-PGH15MQ978"
};

const appId = firebaseConfig.projectId; // Set appId from the project ID
const initialAuthToken = null; // Not used for GitHub Pages hosting

// --- Firebase SDK Imports (v11.6.1) ---
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import {
  getFirestore,
  collection,
  query,
  orderBy,
  doc,
  runTransaction,
  serverTimestamp,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";
import {
  getAuth,
  signInAnonymously,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";

// Initialize Firebase 
let app, db, auth;
let userId = null;
let codesCollectionPath = null;

try {
  app = initializeApp(firebaseConfig);
  db = getFirestore(app);
  auth = getAuth(app);
} catch (e) {
    console.error("Firebase Initialization Failed:", e);
    // Use a non-Firebase fallback userId if initialization fails
    userId = crypto.randomUUID();
    showToast("Firebase failed to initialize. Check console.", "error");
}


// UI elements
const generateBtn = document.getElementById("generateBtn");
const copyBtn = document.getElementById("copyBtn");
const exportBtn = document.getElementById("exportBtn");
const bigCode = document.getElementById("bigCode");
const codesBody = document.getElementById("codesBody");
const countText = document.getElementById("countText");
const maxMessage = document.getElementById("maxMessage");
const appIdDisplay = document.getElementById("appIdDisplay");
const userIdDisplay = document.getElementById("userIdDisplay");
const generateIcon = document.getElementById("generateIcon");

// Constants
let codes = []; // local cache of codes (strings)
let isMaxReached = false;
const MAX_CODES = 2000;
const CODE_LENGTH = 6;
const CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";


/**
 * ====================================================================
 * UX Utilities
 * ====================================================================
 */

/**
 * Shows a temporary, non-blocking toast notification.
 * @param {string} message - The message to display.
 * @param {('success'|'error'|'info')} type - The type of message.
 */
function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return; // Exit if container is missing from HTML
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    
    let icon = '';
    if (type === 'success') icon = '✅';
    if (type === 'error') icon = '❌';
    if (type === 'info') icon = '💡';

    toast.innerHTML = `<span class="toast-icon">${icon}</span><div class="toast-message">${message}</div>`;
    container.appendChild(toast);

    // Force reflow to trigger CSS transition
    void toast.offsetWidth;
    toast.classList.add('show');

    // Hide and remove after 4 seconds
    setTimeout(() => {
        toast.classList.remove('show');
        toast.addEventListener('transitionend', () => toast.remove());
    }, 4000);
}

/**
 * Copies the current code in the big display to the clipboard.
 */
function copyToClipboard() {
    const code = bigCode.textContent.trim();
    if (code === '—' || code === 'Generating...' || code === 'Error' || !code) {
        showToast("No code to copy.", "info");
        return;
    }
    
    // Use the fallback method for copying text (works in more environments/iframes)
    const tempInput = document.createElement('textarea');
    tempInput.value = code;
    document.body.appendChild(tempInput);
    tempInput.select();
    try {
        document.execCommand('copy');
        showToast(`'${code}' copied to clipboard!`, 'success');
    } catch (err) {
        console.error('Copy failed:', err);
        showToast('Failed to copy. Please try again.', 'error');
    }
    document.body.removeChild(tempInput);
}

function updateCountText() {
    countText.textContent = `Loaded ${codes.length} codes`;
    if (codes.length >= MAX_CODES) {
      setMaxReachedState();
    } else {
      isMaxReached = false;
      generateBtn.disabled = false;
      maxMessage.hidden = true;
      generateBtn.innerHTML = `<span id="generateIcon" class="icon">✨</span> Generate`;
    }
}

function setMaxReachedState() {
  isMaxReached = true;
  generateBtn.disabled = true;
  generateBtn.innerHTML = `<span id="generateIcon" class="icon">🛑</span> Max Reached`;
  maxMessage.hidden = false;
  showToast("Maximum number of codes reached.", "info");
}

function setLoadingState(isLoading) {
    if (isLoading) {
        generateBtn.disabled = true;
        generateBtn.innerHTML = '<span class="spinner"></span> Generating...';
        bigCode.textContent = 'Generating...';
    } else {
        generateBtn.disabled = isMaxReached;
        // Restore content based on current state
        generateBtn.innerHTML = isMaxReached 
            ? `<span id="generateIcon" class="icon">🛑</span> Max Reached`
            : `<span id="generateIcon" class="icon">✨</span> Generate`;
        if (bigCode.textContent === 'Generating...') {
            bigCode.textContent = codes.length ? codes[0] : '—';
        }
    }
}

/**
 * ====================================================================
 * Firebase & Data Logic
 * ====================================================================
 */

// Sign in using the anonymous provider
async function ensureSignedIn() {
  if (!auth) return;

  return new Promise((resolve) => {
    onAuthStateChanged(auth, (user) => {
      if (user) {
        userId = user.uid;
        // User is authenticated, set collection path to private user data
        codesCollectionPath = `artifacts/${appId}/users/${userId}/discount_codes`;
        resolve(user);
      } else {
        // Sign in anonymously if no user is found (standard practice for public apps)
        signInAnonymously(auth).then(uc => {
            userId = uc.user.uid;
            codesCollectionPath = `artifacts/${appId}/users/${userId}/discount_codes`;
            resolve(uc.user);
        }).catch(e => {
            console.error("Anonymous sign-in failed. Using random ID:", e);
            userId = crypto.randomUUID(); // Fallback ID for non-persistent local mode
            resolve(null);
        });
      }
      
      // Update UI with IDs
      appIdDisplay.textContent = appId;
      userIdDisplay.textContent = userId;
    });
  });
}

// Set up real-time listener for codes
function setupRealtimeListener() {
  if (!db || !codesCollectionPath) {
    showToast("Firestore is not ready. Data will not be saved/loaded.", "error");
    return;
  }

  const codesColRef = collection(db, codesCollectionPath);
  const q = query(codesColRef, orderBy("createdAt", "desc"));
  
  onSnapshot(q, (snapshot) => {
    codes = [];
    codesBody.innerHTML = "";
    
    snapshot.forEach((d) => {
      const code = d.id; // The document ID is the code
      codes.push(code);

      // Render table row
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.textContent = code;
      tr.appendChild(td);
      codesBody.appendChild(tr);
    });

    // Update main code display and counts
    bigCode.textContent = codes.length ? codes[0] : "—";
    updateCountText();
    
  }, (error) => {
    console.error("Real-time listener failed:", error);
    // Permissions error is the most common failure here
    showToast("Error loading codes. Check Firestore Rules/Permissions.", "error");
  });
}


// Utility: generate a random N-char code (A-Z, 0-9)
function randomCode() {
  let out = "";
  for (let i = 0; i < CODE_LENGTH; i++) {
    out += CHARS.charAt(Math.floor(Math.random() * CHARS.length));
  }
  return out;
}

// Try to atomically add a single unique code.
async function tryAddUniqueCode(retries = 10) {
  if (isMaxReached) {
      return { success: false, reason: "max" };
  }
  
  for (let attempt = 0; attempt < retries; attempt++) {
    const candidate = randomCode();

    try {
      await runTransaction(db, async (tx) => {
        const codeRef = doc(db, codesCollectionPath, candidate);
        const codeSnap = await tx.get(codeRef);
        
        // 1. Check for collision
        if (codeSnap.exists()) {
          throw new Error("COLLISION");
        }
        
        // 2. Client-side max check
        if (codes.length >= MAX_CODES) {
             throw new Error("MAX_REACHED");
        }

        // 3. Create the code doc using the code as the document ID
        tx.set(codeRef, { 
            createdAt: serverTimestamp(),
            code: candidate
        }); 
      });

      return { success: true, code: candidate };
    } catch (err) {
      if (err.message === "MAX_REACHED") {
        return { success: false, reason: "max" };
      }
      if (err.message === "COLLISION") {
          console.warn(`Attempt ${attempt + 1}/${retries}: Code collision, retrying...`);
      } else {
          console.error("Transaction failed (will retry):", err.message || err);
      }
      await new Promise((r) => setTimeout(r, 150));
      continue;
    }
  }
  return { success: false, reason: "failed" };
}

// Handle Generate button click
async function onGenerateClick() {
  if (!db || !codesCollectionPath) {
      showToast("Cannot generate: Firebase/User not ready. Check console.", "error");
      return;
  }
  
  setLoadingState(true);

  try {
    const result = await tryAddUniqueCode(12);
    if (result.success) {
      showToast(`Code '${result.code}' generated successfully!`, 'success');
    } else if (result.reason === "max") {
      setMaxReachedState();
    } else {
      showToast("Failed to generate a unique code after multiple attempts.", "error");
    }
  } catch (e) {
    console.error(e);
    showToast("A critical error occurred during generation.", "error");
  } finally {
    setLoadingState(false);
  }
}


// Export codes as CSV with one column named "codes"
function exportCSV() {
  if (codes.length === 0) {
    showToast("No codes to export.", "info");
    return;
  }
  const header = "codes\n";
  const rows = codes.map((c) => `${c}`).join("\n");
  const csv = header + rows;
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `discount_codes_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("Export successful!", 'success');
}


// Initialize app: sign in, fetch codes, wire UI
async function init() {
  // 1. Initial sign-in (or get anonymous ID)
  await ensureSignedIn();
  
  // 2. Set up real-time listener for codes
  setupRealtimeListener();

  // 3. Wire up UI event listeners
  generateBtn.addEventListener("click", onGenerateClick);
  copyBtn.addEventListener("click", copyToClipboard);
  exportBtn.addEventListener("click", exportCSV);
  
  // Initial state update (will be overwritten by onSnapshot data)
  updateCountText(); 
  
  console.log(`App Initialized. Project ID: ${appId}, User ID: ${userId}`);
}

init();
// End of app.js