// popup.js - Handles the extension popup UI
class WhiskAutomatorPopup {
    constructor() {
        this.prompts = [];
        this.isProcessing = false;
        this.lastMessageTime = 0;
        this.initializeUI();
        this.loadState();
    }

    initializeUI() {
        this.elements = {
            fileInput: document.getElementById('fileInput'),
            delay: document.getElementById('delay'),
            startBtn: document.getElementById('start'),
            stopBtn: document.getElementById('stop'),
            exportBtn: document.getElementById('exportCsv'),
            downloadZipBtn: document.getElementById('downloadZip'),
            status: document.getElementById('status'),
            progress: document.getElementById('progress'),
            progressFill: document.getElementById('progressFill'),
            progressText: document.getElementById('progressText')
        };

        this.bindEvents();
    }

    bindEvents() {
        this.elements.fileInput.addEventListener('change', (e) => this.handleFileUpload(e));
        this.elements.startBtn.addEventListener('click', () => this.startProcessing());
        this.elements.stopBtn.addEventListener('click', () => this.stopProcessing());
        this.elements.exportBtn.addEventListener('click', () => this.exportCsv());
        this.elements.downloadZipBtn.addEventListener('click', () => this.downloadAllImages());

        // Listen for messages from background script
        chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
            this.handleMessage(message, sender, sendResponse);
            return true; // Keep message channel open
        });
    }

    async handleFileUpload(event) {
        const file = event.target.files[0];
        if (!file) return;

        try {
            const text = await this.readFile(file);
            this.prompts = text.split('\n')
                .map(line => line.trim())
                .filter(line => line.length > 0);
            
            this.updateStatus(`Loaded ${this.prompts.length} prompts`, 'idle');
            this.elements.startBtn.disabled = false;
        } catch (error) {
            this.updateStatus('Error reading file', 'error');
            console.error('File reading error:', error);
        }
    }

    readFile(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (e) => resolve(e.target.result);
            reader.onerror = (e) => reject(e);
            reader.readAsText(file);
        });
    }

    async startProcessing() {
        if (this.prompts.length === 0) {
            this.updateStatus('Please upload a prompts file first', 'error');
            return;
        }

        // Check if we're on the correct Whisk page
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        const currentTab = tabs[0];
        
        if (!currentTab.url.includes('labs.google.com/fx/tools/whisk') && 
            !currentTab.url.includes('labs.google/fx/tools/whisk')) {
            this.updateStatus('Please navigate to Google Labs Whisk first', 'error');
            return;
        }

        this.isProcessing = true;
        this.updateUI();
        
        const delay = parseInt(this.elements.delay.value) || 10;
        
        try {
            // Send start message to background script
            await chrome.runtime.sendMessage({
                action: 'start',
                prompts: this.prompts,
                delay: delay
            });

            this.updateStatus('Processing started...', 'running');
            this.elements.progress.classList.remove('hidden');
        } catch (error) {
            console.error('Error starting processing:', error);
            this.updateStatus('Error starting processing', 'error');
            this.isProcessing = false;
            this.updateUI();
        }
    }

    stopProcessing() {
        this.isProcessing = false;
        this.updateUI();
        
        try {
            chrome.runtime.sendMessage({ action: 'stop' });
        } catch (error) {
            console.error('Error stopping processing:', error);
        }
        
        this.updateStatus('Processing stopped', 'idle');
        this.elements.progress.classList.add('hidden');
    }

    exportCsv() {
        try {
            chrome.runtime.sendMessage({ action: 'exportCsv' });
        } catch (error) {
            console.error('Error exporting CSV:', error);
            this.updateStatus('Error exporting CSV', 'error');
        }
    }

    downloadAllImages() {
        try {
            chrome.runtime.sendMessage({ action: 'downloadAllImages' });
            this.updateStatus('Preparing image download...', 'running');
        } catch (error) {
            console.error('Error downloading images:', error);
            this.updateStatus('Error downloading images', 'error');
        }
    }

    handleMessage(message, sender, sendResponse) {
        switch (message.action) {
            case 'updateProgress':
                this.updateProgress(message.processed, message.total);
                break;
            case 'processingComplete':
                this.isProcessing = false;
                this.updateUI();
                this.updateStatus(`Completed! Processed ${message.total} prompts`, 'idle');
                this.elements.downloadZipBtn.classList.remove('hidden'); // Show download button
                setTimeout(() => {
                    this.elements.progress.classList.add('hidden');
                }, 2000);
                break;
            case 'processingError':
                this.updateStatus(`Error: ${message.error}`, 'error');
                break;
            case 'downloadComplete':
                this.updateStatus('Images downloaded successfully!', 'idle');
                break;
            case 'downloadError':
                this.updateStatus(`Download error: ${message.error}`, 'error');
                break;
        }
    }

    updateProgress(processed, total) {
        if (total === 0) return;
        
        const percentage = (processed / total) * 100;
        this.elements.progressFill.style.width = `${percentage}%`;
        this.elements.progressText.textContent = `${processed} / ${total} completed`;
    }

    updateStatus(message, type) {
        this.elements.status.textContent = message;
        this.elements.status.className = `status ${type}`;
    }

    updateUI() {
        this.elements.startBtn.disabled = this.isProcessing || this.prompts.length === 0;
        this.elements.stopBtn.disabled = !this.isProcessing;
        this.elements.fileInput.disabled = this.isProcessing;
        this.elements.delay.disabled = this.isProcessing;
    }

    async loadState() {
        try {
            const result = await chrome.storage.local.get(['processingState']);
            if (result.processingState && result.processingState.isProcessing) {
                this.isProcessing = true;
                this.updateUI();
                this.updateStatus('Processing in progress...', 'running');
                this.elements.progress.classList.remove('hidden');
                
                // Update progress if available
                if (result.processingState.processedCount && result.processingState.totalCount) {
                    this.updateProgress(result.processingState.processedCount, result.processingState.totalCount);
                }
            }
        } catch (error) {
            console.error('Error loading state:', error);
        }

        // Poll for messages and state updates every second
        setInterval(async () => {
            await this.checkForUpdates();
        }, 1000);
    }

    async checkForUpdates() {
        try {
            // Check for new messages
            const result = await chrome.storage.local.get(['popupMessages', 'processingState']);
            
            // Handle messages
            if (result.popupMessages && result.popupMessages.length > 0) {
                const messages = result.popupMessages;
                const lastProcessedTime = this.lastMessageTime || 0;
                
                for (const message of messages) {
                    if (message.timestamp > lastProcessedTime) {
                        this.handleMessage(message, null, () => {});
                        this.lastMessageTime = message.timestamp;
                    }
                }
            }
            
            // Update state from storage
            if (result.processingState) {
                const state = result.processingState;
                
                if (state.isProcessing && !this.isProcessing) {
                    this.isProcessing = true;
                    this.updateUI();
                    this.updateStatus('Processing in progress...', 'running');
                    this.elements.progress.classList.remove('hidden');
                }
                
                if (!state.isProcessing && this.isProcessing) {
                    this.isProcessing = false;
                    this.updateUI();
                    this.updateStatus(`Completed! Processed ${state.processedCount} prompts`, 'idle');
                    setTimeout(() => {
                        this.elements.progress.classList.add('hidden');
                    }, 2000);
                }
                
                if (state.processedCount && state.totalCount) {
                    this.updateProgress(state.processedCount, state.totalCount);
                }
            }
            
        } catch (error) {
            console.error('Error checking for updates:', error);
        }
    }
}

// Initialize popup when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    new WhiskAutomatorPopup();
});