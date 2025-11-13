// content.js - Injected into Whisk pages to interact with the UI
class WhiskAutomatorContent {
    constructor() {
        this.currentPrompt = null;
        this.isWaitingForResult = false;
        this.resultCheckInterval = null;
        this.setupMessageListener();
        console.log('Whisk Automator content script loaded');
    }

    setupMessageListener() {
        chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
            this.handleMessage(message, sender, sendResponse);
            return true; // Keep the message channel open for async responses
        });
    }

    async handleMessage(message, sender, sendResponse) {
        switch (message.action) {
            case 'processPrompt':
                await this.processPrompt(message.prompt);
                sendResponse({ success: true });
                break;
            case 'captureImage':
                await this.captureImage(message.prompt);
                sendResponse({ success: true });
                break;
            case 'checkPageReady':
                sendResponse({ ready: this.isWhiskPageReady() });
                break;
        }
    }

    isWhiskPageReady() {
        // Check if the essential Whisk UI elements are present
        const textarea = this.findPromptInput();
        const submitButton = this.findSubmitButton();
        
        return textarea !== null && submitButton !== null;
    }

    findPromptInput() {
        // Try multiple selectors for the prompt input in the current Whisk interface
        const selectors = [
            'textarea[placeholder*="Describe your idea"]',
            'textarea[placeholder*="roll the dice"]', 
            'textarea[placeholder*="prompt"]',
            'textarea[placeholder*="idea"]',
            'textarea',
            'input[type="text"][placeholder*="prompt"]',
            'input[type="text"][placeholder*="idea"]',
            '[contenteditable="true"]'
        ];

        for (const selector of selectors) {
            const element = document.querySelector(selector);
            if (element && element.offsetParent !== null) { // Check if visible
                console.log(`Found prompt input with selector: ${selector}`);
                return element;
            }
        }

        console.warn('Could not find prompt input field');
        return null;
    }

    findSubmitButton() {
        // Try multiple selectors for the submit button in current Whisk UI
        const selectors = [
            'button[type="submit"]',
            'button[aria-label*="generate"]',
            'button[aria-label*="create"]',
            'button[data-testid*="submit"]',
            'button[data-testid*="generate"]'
        ];

        for (const selector of selectors) {
            const element = document.querySelector(selector);
            if (element && !element.disabled && element.offsetParent !== null) {
                console.log(`Found submit button with selector: ${selector}`);
                return element;
            }
        }

        // Fallback: look for buttons with generate-related text
        const buttons = document.querySelectorAll('button');
        for (const button of buttons) {
            const text = button.textContent.toLowerCase();
            if ((text.includes('generate') || text.includes('create') || text.includes('go') || 
                 text.includes('submit') || text.includes('mix') || text.includes('whisk')) && 
                !button.disabled && button.offsetParent !== null) {
                console.log('Found submit button by text content:', text);
                return button;
            }
        }

        // Look for any prominent button (often the main action button)
        const prominentButtons = document.querySelectorAll('button[class*="primary"], button[class*="main"], button[class*="action"]');
        for (const button of prominentButtons) {
            if (!button.disabled && button.offsetParent !== null) {
                console.log('Found prominent button');
                return button;
            }
        }

        console.warn('Could not find submit button');
        return null;
    }

    async processPrompt(prompt) {
        try {
            console.log('Processing prompt:', prompt);
            this.currentPrompt = prompt;
            
            const input = this.findPromptInput();
            if (!input) {
                throw new Error('Could not find prompt input field');
            }

            // Clear existing content and set new prompt
            input.focus();
            input.select();
            input.value = '';
            
            // Use different methods to set the value
            input.value = prompt;
            
            // Trigger various events to ensure the UI recognizes the change
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
            input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));

            // Wait a moment for the UI to process
            await this.wait(1000);

            const submitButton = this.findSubmitButton();
            if (!submitButton) {
                throw new Error('Could not find submit button');
            }

            // Click the submit button
            submitButton.click();
            console.log('Prompt submitted successfully');

            // Start monitoring for results
            this.startResultMonitoring();

        } catch (error) {
            console.error('Error processing prompt:', error);
            chrome.runtime.sendMessage({
                action: 'promptError',
                error: error.message,
                prompt: prompt
            });
        }
    }

    startResultMonitoring() {
        this.isWaitingForResult = true;
        let checkCount = 0;
        const maxChecks = 60; // Check for 2 minutes max

        this.resultCheckInterval = setInterval(() => {
            checkCount++;
            
            if (checkCount > maxChecks) {
                this.stopResultMonitoring();
                chrome.runtime.sendMessage({
                    action: 'promptError',
                    error: 'Timeout waiting for result',
                    prompt: this.currentPrompt
                });
                return;
            }

            const image = this.findGeneratedImage();
            if (image) {
                this.stopResultMonitoring();
                this.captureImage(this.currentPrompt);
            }
        }, 2000); // Check every 2 seconds
    }

    stopResultMonitoring() {
        if (this.resultCheckInterval) {
            clearInterval(this.resultCheckInterval);
            this.resultCheckInterval = null;
        }
        this.isWaitingForResult = false;
    }

    findGeneratedImage() {
        // Try multiple selectors for generated images
        const selectors = [
            'img[src*="googleusercontent.com"]',
            'img[alt*="generated"]',
            'img[alt*="Generated"]',
            'img[data-testid*="result"]',
            'img[data-testid*="generated"]',
            '.result-image img',
            '.generated-image img',
            '[data-testid="result"] img'
        ];

        for (const selector of selectors) {
            const images = document.querySelectorAll(selector);
            for (const img of images) {
                // Check if image has loaded and has valid dimensions
                if (img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
                    console.log(`Found generated image with selector: ${selector}`);
                    return img;
                }
            }
        }

        // Fallback: look for any recently loaded images
        const allImages = document.querySelectorAll('img');
        for (const img of allImages) {
            if (img.complete && img.naturalWidth > 200 && img.naturalHeight > 200 && img.src.includes('http')) {
                console.log('Found potential generated image by size');
                return img;
            }
        }

        return null;
    }

    async captureImage(prompt) {
        try {
            const image = this.findGeneratedImage();
            if (!image) {
                throw new Error('Could not find generated image');
            }

            console.log('Capturing image for prompt:', prompt);
            
            // Send the image URL to background script for download
            chrome.runtime.sendMessage({
                action: 'downloadImage',
                url: image.src,
                prompt: prompt
            });

        } catch (error) {
            console.error('Error capturing image:', error);
            chrome.runtime.sendMessage({
                action: 'captureError',
                error: error.message,
                prompt: prompt
            });
        }
    }

    wait(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}

// Initialize content script when DOM is ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        new WhiskAutomatorContent();
    });
} else {
    new WhiskAutomatorContent();
}