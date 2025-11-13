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
            case 'collectAllImages':
                await this.collectAllImages();
                sendResponse({ success: true });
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
            
            // Send the image URL to background script for collection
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

    async collectAllImages() {
        try {
            console.log('Collecting all generated images from page');
            
            // Find all generated images on the page
            const images = this.findAllGeneratedImages();
            
            if (images.length === 0) {
                throw new Error('No generated images found on page');
            }

            console.log(`Found ${images.length} images to collect`);

            // Create and download ZIP file
            await this.createAndDownloadZip(images);

        } catch (error) {
            console.error('Error collecting all images:', error);
            chrome.runtime.sendMessage({
                action: 'downloadError',
                error: error.message
            });
        }
    }

    findAllGeneratedImages() {
        const images = [];
        
        // Try multiple selectors to find all generated images
        const selectors = [
            'img[src*="googleusercontent.com"]',
            'img[src*="googleapis.com"]',
            'img[alt*="generated"]',
            'img[alt*="Generated"]',
            '[data-testid*="result"] img',
            '[data-testid*="generated"] img'
        ];

        for (const selector of selectors) {
            const foundImages = document.querySelectorAll(selector);
            foundImages.forEach(img => {
                if (img.complete && img.naturalWidth > 200 && img.naturalHeight > 200) {
                    // Avoid duplicates
                    if (!images.some(existing => existing.src === img.src)) {
                        images.push(img);
                    }
                }
            });
        }

        // Fallback: look for any large images that might be results
        if (images.length === 0) {
            const allImages = document.querySelectorAll('img');
            allImages.forEach(img => {
                if (img.complete && 
                    img.naturalWidth > 300 && 
                    img.naturalHeight > 300 && 
                    img.src.includes('http') &&
                    !img.src.includes('icon') &&
                    !img.src.includes('logo')) {
                    images.push(img);
                }
            });
        }

        return images;
    }

    async createAndDownloadZip(images) {
        try {
            // We'll use JSZip library - need to inject it first
            await this.loadJSZip();
            
            const zip = new JSZip();
            const imagePromises = [];

            // Add each image to the ZIP
            for (let i = 0; i < images.length; i++) {
                const img = images[i];
                const promise = this.addImageToZip(zip, img, i + 1);
                imagePromises.push(promise);
            }

            // Wait for all images to be processed
            await Promise.all(imagePromises);

            // Generate ZIP file
            const zipBlob = await zip.generateAsync({ type: 'blob' });
            
            // Create download link
            const url = URL.createObjectURL(zipBlob);
            const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
            const filename = `whisk-generated-images-${timestamp}.zip`;

            // Download the ZIP file
            const link = document.createElement('a');
            link.href = url;
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);

            // Clean up
            setTimeout(() => URL.revokeObjectURL(url), 1000);

            console.log(`Downloaded ${images.length} images as ${filename}`);
            chrome.runtime.sendMessage({
                action: 'downloadComplete',
                count: images.length,
                filename: filename
            });

        } catch (error) {
            throw new Error(`Failed to create ZIP: ${error.message}`);
        }
    }

    async loadJSZip() {
        return new Promise((resolve, reject) => {
            if (window.JSZip) {
                resolve();
                return;
            }

            const script = document.createElement('script');
            script.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
            script.onload = resolve;
            script.onerror = () => reject(new Error('Failed to load JSZip library'));
            document.head.appendChild(script);
        });
    }

    async addImageToZip(zip, img, index) {
        try {
            // Convert image to blob
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
            
            ctx.drawImage(img, 0, 0);
            
            return new Promise((resolve) => {
                canvas.toBlob((blob) => {
                    const filename = `whisk-image-${String(index).padStart(3, '0')}.png`;
                    zip.file(filename, blob);
                    resolve();
                }, 'image/png');
            });
        } catch (error) {
            console.error(`Error adding image ${index} to ZIP:`, error);
            // Continue with other images even if one fails
            return Promise.resolve();
        }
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