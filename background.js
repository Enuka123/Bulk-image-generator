// background.js - Service worker for managing automation state and downloads
class WhiskAutomatorBackground {
    constructor() {
        this.queue = [];
        this.processingInterval = null;
        this.csvData = ['prompt,filename,timestamp,status'];
        this.isProcessing = false;
        this.processedCount = 0;
        this.totalCount = 0;
        this.currentDelay = 10000; // Default 10 seconds
        
        this.setupMessageListener();
        console.log('Whisk Automator background script initialized');
    }

    setupMessageListener() {
        chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
            // Handle message asynchronously
            this.handleMessageAsync(message, sender, sendResponse);
            return true; // Keep message channel open for async responses
        });
    }

    async handleMessageAsync(message, sender, sendResponse) {
        try {
            await this.handleMessage(message, sender, sendResponse);
        } catch (error) {
            console.error('Error handling message:', error);
            sendResponse({ success: false, error: error.message });
        }
    }

    async handleMessage(message, sender, sendResponse) {
        switch (message.action) {
            case 'start':
                await this.startProcessing(message.prompts, message.delay);
                sendResponse({ success: true });
                break;
            case 'stop':
                this.stopProcessing();
                sendResponse({ success: true });
                break;
            case 'downloadImage':
                await this.downloadImage(message.url, message.prompt);
                sendResponse({ success: true });
                break;
            case 'exportCsv':
                this.exportCsv();
                sendResponse({ success: true });
                break;
            case 'promptError':
                this.handlePromptError(message.error, message.prompt);
                sendResponse({ success: true });
                break;
            case 'captureError':
                this.handleCaptureError(message.error, message.prompt);
                sendResponse({ success: true });
                break;
        }
    }

    async startProcessing(prompts, delay) {
        if (this.isProcessing) {
            console.log('Already processing, ignoring start request');
            return;
        }

        this.queue = [...prompts];
        this.totalCount = prompts.length;
        this.processedCount = 0;
        this.currentDelay = (delay || 10) * 1000;
        this.isProcessing = true;

        // Save processing state
        await this.saveState();

        console.log(`Starting processing of ${this.totalCount} prompts with ${delay}s delay`);
        
        // Start processing immediately, then continue with intervals
        this.processNextPrompt();
        
        this.processingInterval = setInterval(() => {
            this.processNextPrompt();
        }, this.currentDelay);
    }

    stopProcessing() {
        console.log('Stopping processing');
        
        this.isProcessing = false;
        this.queue = [];
        
        if (this.processingInterval) {
            clearInterval(this.processingInterval);
            this.processingInterval = null;
        }

        this.saveState();
        this.broadcastToPopup({ action: 'processingComplete', total: this.processedCount });
    }

    async processNextPrompt() {
        if (this.queue.length === 0) {
            console.log('Queue empty, stopping processing');
            this.stopProcessing();
            return;
        }

        const prompt = this.queue.shift();
        console.log(`Processing prompt ${this.processedCount + 1}/${this.totalCount}: ${prompt}`);

        try {
            // Get the active Whisk tab
            const tabs = await chrome.tabs.query({ 
                url: [
                    'https://labs.google.com/fx/tools/whisk/*',
                    'https://labs.google/fx/tools/whisk/*'
                ]
            });

            if (tabs.length === 0) {
                throw new Error('No Whisk tab found. Please open Google Labs Whisk.');
            }

            const activeTab = tabs[0];

            // First check if the page is ready
            const response = await chrome.tabs.sendMessage(activeTab.id, {
                action: 'checkPageReady'
            });

            if (!response || !response.ready) {
                throw new Error('Whisk page is not ready. Please refresh the page.');
            }

            // Send the prompt to be processed
            await chrome.tabs.sendMessage(activeTab.id, {
                action: 'processPrompt',
                prompt: prompt
            });

            // Update progress
            this.processedCount++;
            this.broadcastToPopup({
                action: 'updateProgress',
                processed: this.processedCount,
                total: this.totalCount
            });

            await this.saveState();

        } catch (error) {
            console.error('Error processing prompt:', error);
            this.handlePromptError(error.message, prompt);
        }
    }

    async downloadImage(imageUrl, prompt) {
        try {
            console.log('Downloading image for prompt:', prompt);
            
            // Generate unique filename
            const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
            const filename = `whisk_${timestamp}_${this.processedCount}.png`;

            // Download the image
            const downloadId = await chrome.downloads.download({
                url: imageUrl,
                filename: `whisk-automator/${filename}`
            });

            console.log('Download started:', downloadId);

            // Log to CSV
            const csvTimestamp = new Date().toISOString();
            this.csvData.push(`"${this.escapeCSV(prompt)}","${filename}","${csvTimestamp}","success"`);

            await this.saveState();

        } catch (error) {
            console.error('Error downloading image:', error);
            this.handleCaptureError(error.message, prompt);
        }
    }

    handlePromptError(error, prompt) {
        console.error(`Prompt error for "${prompt}":`, error);
        
        // Log error to CSV
        const timestamp = new Date().toISOString();
        this.csvData.push(`"${this.escapeCSV(prompt)}","","${timestamp}","error: ${this.escapeCSV(error)}"`);
        
        this.broadcastToPopup({
            action: 'processingError',
            error: error,
            prompt: prompt
        });
    }

    handleCaptureError(error, prompt) {
        console.error(`Capture error for "${prompt}":`, error);
        
        // Log error to CSV
        const timestamp = new Date().toISOString();
        this.csvData.push(`"${this.escapeCSV(prompt)}","","${timestamp}","capture_error: ${this.escapeCSV(error)}"`);
    }

    async exportCsv() {
        try {
            const csvContent = this.csvData.join('\n');
            const blob = new Blob([csvContent], { type: 'text/csv' });
            const url = URL.createObjectURL(blob);
            
            const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
            const filename = `whisk-automator-results-${timestamp}.csv`;

            await chrome.downloads.download({
                url: url,
                filename: filename
            });

            console.log('CSV exported:', filename);
            
            // Clean up the blob URL
            setTimeout(() => URL.revokeObjectURL(url), 1000);

        } catch (error) {
            console.error('Error exporting CSV:', error);
        }
    }

    escapeCSV(text) {
        if (typeof text !== 'string') return text;
        return text.replace(/"/g, '""');
    }

    async saveState() {
        try {
            await chrome.storage.local.set({
                processingState: {
                    isProcessing: this.isProcessing,
                    queue: this.queue,
                    processedCount: this.processedCount,
                    totalCount: this.totalCount,
                    csvData: this.csvData
                }
            });
        } catch (error) {
            console.error('Error saving state:', error);
        }
    }

    async loadState() {
        try {
            const result = await chrome.storage.local.get(['processingState']);
            if (result.processingState) {
                const state = result.processingState;
                this.isProcessing = state.isProcessing || false;
                this.queue = state.queue || [];
                this.processedCount = state.processedCount || 0;
                this.totalCount = state.totalCount || 0;
                this.csvData = state.csvData || ['prompt,filename,timestamp,status'];
                
                // If we were processing before, resume
                if (this.isProcessing && this.queue.length > 0) {
                    console.log('Resuming processing from previous session');
                    this.startProcessing(this.queue, 10); // Resume with default delay
                }
            }
        } catch (error) {
            console.error('Error loading state:', error);
        }
    }

    broadcastToPopup(message) {
        // Store message in storage for popup to read
        chrome.storage.local.get(['popupMessages']).then(result => {
            const messages = result.popupMessages || [];
            messages.push({ ...message, timestamp: Date.now() });
            
            // Keep only last 10 messages
            if (messages.length > 10) {
                messages.splice(0, messages.length - 10);
            }
            
            return chrome.storage.local.set({ popupMessages: messages });
        }).catch(error => {
            console.error('Error storing popup message:', error);
        });
    }
}

// Initialize background script
const whiskAutomator = new WhiskAutomatorBackground();

// Load state when service worker starts
chrome.runtime.onStartup.addListener(() => {
    whiskAutomator.loadState();
});

chrome.runtime.onInstalled.addListener(() => {
    console.log('Whisk Automator extension installed');
});