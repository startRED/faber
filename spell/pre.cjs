const { contextBridge, webFrame } = require('electron');
contextBridge.exposeInMainWorld('sp', { bad: (w) => webFrame.isWordMisspelled(w), more: (w) => webFrame.getWordSuggestions(w) });
