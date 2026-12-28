// src/stores/storagePrimitives.ts
// The localStorage read/write primitives every settings store shares.
//
// Moved out of useSettingsUiStore so the domain stores split out of it do not have to import
// from each other just to read a boolean. Behaviour is unchanged, including the SSR guard.

export const getStoredBoolean = (key: string, fallback: boolean) => {
    if (typeof window === 'undefined') {
        return fallback;
    }

    const saved = localStorage.getItem(key);
    return saved !== null ? saved === 'true' : fallback;
};

export const setStoredBoolean = (key: string, value: boolean) => {
    if (typeof window !== 'undefined') {
        localStorage.setItem(key, String(value));
    }
};

export const setStoredString = (key: string, value: string) => {
    if (typeof window !== 'undefined') {
        localStorage.setItem(key, value);
    }
};

export const getStoredString = (key: string, fallback: string) => {
    if (typeof window === 'undefined') {
        return fallback;
    }

    return localStorage.getItem(key) || fallback;
};

export const removeStoredKey = (key: string) => {
    if (typeof window !== 'undefined') {
        localStorage.removeItem(key);
    }
};

// A synchronous import can fail between two store setters. Release extra space before restoring larger values.
export function storageRollback() {
    if (typeof window === 'undefined') return () => {};
    const before = new Map(Object.keys(localStorage).map(key => [key, localStorage.getItem(key)!]));
    return () => {
        const restore: [string, string][] = [];
        for (const key of Object.keys(localStorage)) {
            if (!before.has(key)) localStorage.removeItem(key);
        }
        for (const [key, previous] of before) {
            const current = localStorage.getItem(key);
            if (current === previous) continue;
            if (current !== null && current.length >= previous.length) localStorage.setItem(key, previous);
            else restore.push([key, previous]);
        }
        for (const [key, previous] of restore) localStorage.setItem(key, previous);
    };
}
