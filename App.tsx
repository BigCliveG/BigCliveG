
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { GoogleGenAI, Modality } from '@google/genai';
import { INITIAL_IMAGE_BASE64 } from './constants';
import { ImageData } from './types';
import { Spinner } from './components/Spinner';
import { UploadIcon, ResetIcon, EditIcon, AnimateIcon, MagicIcon, VideoIcon, DownloadIcon } from './components/icons';
import { blobToBase64, decode, decodeAudioData } from './utils';

const App = () => {
  const [originalImage, setOriginalImage] = useState < ImageData > ({
    base64: INITIAL_IMAGE_BASE64,
    mimeType: 'image/jpeg',
  });
  const [currentImage, setCurrentImage] = useState < ImageData > ({ ...originalImage });
  const [videoUrl, setVideoUrl] = useState < string | null > (null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const [prompt, setPrompt] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('');
  const [error, setError] = useState < string | null > (null);
  const [activeTab, setActiveTab] = useState < 'edit' | 'animate' > ('edit');
  const [apiKeySelected, setApiKeySelected] = useState(false);

  const fileInputRef = useRef < HTMLInputElement > (null);

  const checkApiKey = useCallback(async () => {
    const hasKey = await window.aistudio.hasSelectedApiKey();
    setApiKeySelected(hasKey);
  }, []);

  useEffect(() => {
    checkApiKey();
  }, [checkApiKey]);

  const handleImageUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        const base64String = (reader.result as string).split(',')[1];
        const newImage = { base64: base64String, mimeType: file.type };
        setOriginalImage(newImage);
        setCurrentImage(newImage);
        setVideoUrl(null);
        setError(null);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleReset = () => {
    setCurrentImage({ ...originalImage });
    setVideoUrl(null);
    if (audioSourceRef.current) {
        try {
            audioSourceRef.current.stop();
        } catch(e) {}
      audioSourceRef.current = null;
    }
    setPrompt('');
    setError(null);
  };

  const handleEditImage = async () => {
    if (!prompt) {
      setError('Please enter a prompt to edit the image.');
      return;
    }
    setIsLoading(true);
    setLoadingMessage('Applying edit...');
    setError(null);
    setVideoUrl(null);

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash-image',
        contents: {
          parts: [
            { inlineData: { data: currentImage.base64, mimeType: currentImage.mimeType } },
            { text: prompt },
          ],
        },
        config: {
          responseModalities: [Modality.IMAGE],
        },
      });

      const firstPart = response.candidates?.[0]?.content?.parts?.[0];
      if (firstPart?.inlineData) {
        setCurrentImage({
          base64: firstPart.inlineData.data,
          mimeType: firstPart.inlineData.mimeType,
        });
      } else {
        setError('Could not edit the image. Please try a different prompt.');
      }
    } catch (e) {
      console.error(e);
      setError('Failed to edit image. Please check the console for more details.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleAnimateImage = async () => {
    if (!apiKeySelected) {
        await window.aistudio.openSelectKey();
        setApiKeySelected(true); // Assume success to avoid race condition
    }

    setIsLoading(true);
    setError(null);
    setVideoUrl(null);
    if (audioSourceRef.current) {
      try {
        audioSourceRef.current.stop();
      } catch (e) {}
      audioSourceRef.current = null;
    }

    const loadingMessages = [
        "Warming up the animation engine...",
        "Analyzing image composition...",
        "Rendering initial video frames...",
        "This can take a few minutes, please wait...",
        "Applying subtle motion effects...",
        "Enhancing visual details...",
        "Almost there, finalizing your video...",
    ];

    let messageIndex = 0;
    setLoadingMessage(loadingMessages[0]);
    const messageInterval = setInterval(() => {
        messageIndex = (messageIndex + 1) % loadingMessages.length;
        setLoadingMessage(loadingMessages[messageIndex]);
    }, 3000);

    try {
        const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
        
        console.log("Generating video with a 16:9 aspect ratio.");

        // Generate Video by providing just an image.
        // The aspect ratio must be one of the supported values.
        let operation = await ai.models.generateVideos({
            model: 'veo-3.1-fast-generate-preview',
            image: { imageBytes: currentImage.base64, mimeType: currentImage.mimeType },
            config: { 
                numberOfVideos: 1, 
                resolution: '720p', 
                aspectRatio: '16:9' // Use a widescreen aspect ratio
            }
        });

        while (!operation.done) {
            await new Promise(resolve => setTimeout(resolve, 5000));
            operation = await ai.operations.getVideosOperation({operation: operation});
        }
        
        clearInterval(messageInterval);

        // Check for errors in the completed operation
        if (operation.error) {
            console.error('Video Generation Error:', operation.error);
            const opError = operation.error as any;
            throw new Error(`Video generation failed: ${opError.message || 'An unknown error occurred during video processing.'}`);
        }

        const downloadLink = operation.response?.generatedVideos?.[0]?.video?.uri;
        if (!downloadLink) {
             console.error('Video generation finished but response is missing data:', JSON.stringify(operation, null, 2));
             const raiReasons = (operation.response as any)?.raiMediaFilteredReasons?.join(' ');
             if (raiReasons) {
                throw new Error(`Video generation failed due to content policy: ${raiReasons}`);
             }
             throw new Error("Video generation completed, but failed to produce a download link. This can happen due to content policy filters. Please try again.");
        }

        const videoResponse = await fetch(`${downloadLink}&key=${process.env.API_KEY}`);
        const videoBlob = await videoResponse.blob();
        setVideoUrl(URL.createObjectURL(videoBlob));

        // Generate Audio
        setLoadingMessage("Adding a final touch...");
        const phrasePromptResponse = await ai.models.generateContent({
            model: 'gemini-2.5-pro',
            contents: {
                parts: [{
                    text: `Based on this image, write a single, short, heartwarming phrase (under 10 words) that captures the mood. For example: "A moment frozen in time." or "Cherished memories."`
                },{
                    inlineData: {
                        data: currentImage.base64,
                        mimeType: currentImage.mimeType
                    }
                }]
            }
        });
        const heartwarmingPhrase = phrasePromptResponse.text;

        const audioResponse = await ai.models.generateContent({
            model: "gemini-2.5-flash-preview-tts",
            contents: [{ parts: [{ text: heartwarmingPhrase }] }],
            config: {
                responseModalities: [Modality.AUDIO],
                speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } },
            },
        });

        const base64Audio = audioResponse.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (base64Audio) {
            if (!audioContextRef.current) {
                audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
            }
            const audioContext = audioContextRef.current;
            if (audioContext.state === 'suspended') {
                await audioContext.resume();
            }
            const audioBuffer = await decodeAudioData(
                decode(base64Audio),
                audioContext,
                24000,
                1,
            );
            const source = audioContext.createBufferSource();
            source.buffer = audioBuffer;
            source.loop = false;
            source.connect(audioContext.destination);
            audioSourceRef.current = source;
        }

    } catch (e: any) {
        clearInterval(messageInterval);
        console.error(e);
        let errorMessage = e.message || 'Failed to animate image. Please check the console.';
        if (e.message?.includes('Requested entity was not found')) {
            errorMessage = 'API Key is invalid. Please select a valid key and try again.';
            setApiKeySelected(false);
        }
        setError(errorMessage);
    } finally {
        setIsLoading(false);
    }
  };

  useEffect(() => {
    if (videoUrl && audioSourceRef.current) {
        audioSourceRef.current.start();
    }
    return () => {
        if (audioSourceRef.current) {
            try {
                audioSourceRef.current.stop();
            } catch (e) {
                // Can throw if not playing.
            }
            audioSourceRef.current = null; // Clean up
        }
    }
  }, [videoUrl]);

  return (
    <div className="min-h-screen bg-gray-900 text-white flex flex-col items-center p-4 sm:p-6 lg:p-8 font-sans">
      <header className="w-full max-w-6xl text-center mb-6">
        <h1 className="text-4xl sm:text-5xl font-bold text-transparent bg-clip-text bg-gradient-to-r from-purple-400 to-indigo-600">
          AI Image Animator
        </h1>
        <p className="text-gray-400 mt-2">Edit your images with text or bring them to life with video and sound.</p>
      </header>

      <main className="w-full max-w-6xl flex flex-col lg:flex-row gap-8">
        {/* Left Panel: Image/Video Display */}
        <div className="lg:w-2/3 w-full aspect-video bg-gray-800 rounded-xl shadow-2xl flex items-center justify-center overflow-hidden relative">
          {isLoading && (
            <div className="absolute inset-0 bg-black bg-opacity-70 flex flex-col items-center justify-center z-10">
              <Spinner />
              <p className="mt-4 text-lg text-gray-300 animate-pulse">{loadingMessage}</p>
            </div>
          )}
          {error && !isLoading && (
             <div className="absolute inset-0 bg-black bg-opacity-70 flex items-center justify-center z-10 p-4">
                <p className="text-red-400 text-center">{error}</p>
             </div>
          )}
          {videoUrl ? (
            <video
              src={videoUrl}
              autoPlay
              loop
              muted
              playsInline
              className="w-full h-full object-contain"
            />
          ) : (
            <img
              src={`data:${currentImage.mimeType};base64,${currentImage.base64}`}
              alt="User content"
              className="w-full h-full object-contain"
            />
          )}
        </div>

        {/* Right Panel: Controls */}
        <div className="lg:w-1/3 w-full bg-gray-800 rounded-xl shadow-2xl p-6 flex flex-col">
          <div className="flex border-b border-gray-700 mb-4">
            <button onClick={() => setActiveTab('edit')} className={`flex-1 py-2 text-center font-semibold rounded-t-lg transition-colors ${activeTab === 'edit' ? 'bg-indigo-600 text-white' : 'text-gray-400 hover:bg-gray-700'}`}>
              <EditIcon /> Edit Image
            </button>
            <button onClick={() => setActiveTab('animate')} className={`flex-1 py-2 text-center font-semibold rounded-t-lg transition-colors ${activeTab === 'animate' ? 'bg-indigo-600 text-white' : 'text-gray-400 hover:bg-gray-700'}`}>
              <AnimateIcon /> Animate Image
            </button>
          </div>

          <div className="flex-grow">
            {activeTab === 'edit' ? (
              <div className="flex flex-col h-full">
                <p className="text-gray-400 mb-2">Describe the changes you want to make.</p>
                <textarea
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="e.g., Add a retro filter, make it black and white..."
                  className="w-full p-2 bg-gray-700 border border-gray-600 rounded-md mb-4 focus:ring-2 focus:ring-indigo-500 focus:outline-none flex-grow"
                  rows={4}
                  disabled={isLoading}
                />
                <button
                  onClick={handleEditImage}
                  disabled={isLoading}
                  className="w-full bg-purple-600 hover:bg-purple-700 disabled:bg-gray-600 text-white font-bold py-3 px-4 rounded-md flex items-center justify-center transition-transform transform hover:scale-105"
                >
                  <MagicIcon /> {isLoading ? 'Applying...' : 'Apply Edit'}
                </button>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center h-full text-center">
                 {videoUrl && !isLoading ? (
                    <>
                        <p className="text-gray-400 mb-4">Your animation is complete!</p>
                        <a
                            href={videoUrl}
                            download="ai_animated_video.mp4"
                            className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-3 px-4 rounded-md flex items-center justify-center transition-transform transform hover:scale-105"
                        >
                            <DownloadIcon /> Download Video
                        </a>
                    </>
                 ) : (
                    <>
                        <p className="text-gray-400 mb-4">Transform your static image into a short, animated video clip with ambient sound.</p>
                        {!apiKeySelected && !isLoading && (
                            <div className="mb-4 p-3 bg-yellow-900 border border-yellow-700 text-yellow-200 rounded-lg">
                                <p>Video generation requires an API key. You will be prompted to select one.</p>
                            </div>
                        )}
                         <button
                            onClick={handleAnimateImage}
                            disabled={isLoading}
                            className="w-full bg-green-600 hover:bg-green-700 disabled:bg-gray-600 text-white font-bold py-3 px-4 rounded-md flex items-center justify-center transition-transform transform hover:scale-105"
                         >
                            <VideoIcon /> {isLoading ? 'Animating...' : 'Animate Image'}
                         </button>
                    </>
                 )}
              </div>
            )}
          </div>
          
          <div className="border-t border-gray-700 mt-6 pt-6 flex gap-4">
             <input
              type="file"
              ref={fileInputRef}
              onChange={handleImageUpload}
              accept="image/*"
              className="hidden"
            />
            <button
                onClick={() => fileInputRef.current?.click()}
                disabled={isLoading}
                className="flex-1 bg-gray-600 hover:bg-gray-700 disabled:bg-gray-700 text-white font-bold py-2 px-4 rounded-md flex items-center justify-center transition"
            >
                <UploadIcon /> Upload
            </button>
            <button
                onClick={handleReset}
                disabled={isLoading}
                className="flex-1 bg-gray-600 hover:bg-gray-700 disabled:bg-gray-700 text-white font-bold py-2 px-4 rounded-md flex items-center justify-center transition"
            >
               <ResetIcon /> Reset
            </button>
          </div>
        </div>
      </main>
    </div>
  );
};

export default App;
