import { GoogleGenAI } from "@google/genai";
import axios from "axios";
import { cloudinary } from "../config/cloudinary.js";
import { Generation } from "../models/Generation.js";
import { Post } from "../models/Post.js";
// Helper to poll Leonardo.ai
// const pollLeonardoJob = async (generationId: string, apiKey: string) : Promise<string>=>{
//     const maxRetries = 20;
//     const delay = 5000;
//     for(let i = 0; i < maxRetries; i++){
//         try {
//            const response = await axios.get(`https://cloud.leonardo.ai/api/rest/v1/generations/${generationId}`, {headers: {
//             accept: "application/json", authorization: `Bearer ${apiKey}`
//            }})
//            const generation = response.data.generations_by_pk;
//            if(generation.status === "COMPLETE"){
//             if(generation.generated_images && generation.generated_images.length > 0){
//                 return generation.generated_images[0].url;
//             }
//             throw new Error("Generation complete but no images found.")
//            }
//            if(generation.status === "FAILED"){
//             throw new Error("Leonardo.ai generation failed.")
//            }
//         } catch (err: any) {
//             console.error("Polling error:", err?.response?.data || err.message);
//         }
//         await new Promise((resolve)=> setTimeout(resolve, delay));
//     }
//     throw new Error("Leonardo.ai generation timed out.")
// }
// Generate post
// POST /api/posts/generate
export const generatePost = async (req, res) => {
    try {
        const { prompt, tone, generateImage } = req.body;
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
            res.status(400).json({
                message: "Gemini API Key is missing. Please add it to your server/.env file.",
            });
            return;
        }
        const ai = new GoogleGenAI({ apiKey });
        // Generate Text
        const textResponse = await ai.models.generateContent({
            model: "gemini-3.5-flash-lite",
            contents: `Generate a social media post based on this prompt: "${prompt}". 
            Tone: ${tone}. 
            Include relevant hashtags.
            Format the response as JSON with "content" and "imagePrompt" fields. 
            The "imagePrompt" should be a highly descriptive prompt for an image generator that complements the post.`,
        });
        let content = "";
        let imagePrompt = prompt;
        try {
            const rawText = textResponse.text || "";
            const jsonMatch = rawText.match(/\{[\s\S]*\}/);
            const data = jsonMatch
                ? JSON.parse(jsonMatch[0])
                : { content: rawText, imagePrompt: prompt };
            content = data.content;
            imagePrompt = data.imagePrompt;
        }
        catch (e) {
            content = textResponse.text || "";
        }
        // let mediaUrl = "";
        // if(generateImage){
        //    try {
        //     const leonardoKey = process.env.LEONARDO_API_KEY;
        //     if(leonardoKey){
        //         // Use Leonardo.ai for image generation
        //         const leoResponse = await axios.post(
        //             "https://cloud.leonardo.ai/api/rest/v2/generations",
        //             {
        //                 "public": false,
        //                 "model": "gpt-image-2",
        //                 "parameters": {
        //                     "quality": "LOW",
        //                     "prompt": imagePrompt,
        //                     "quantity": 1,
        //                     "width": 1024,
        //                     "height": 1024,
        //                     "prompt_enhance": "OFF"
        //                 }
        //             },{
        //                 headers:{
        //                     accept: "application/json",
        //                     authorization: `Bearer ${leonardoKey}`,
        //                     "content-type": "application/json",
        //                 }
        //             }
        //         )
        //         const generationId = leoResponse.data.generate.generationId;
        //         const tempUrl = await pollLeonardoJob(generationId, leonardoKey);
        //         // Upload to Cloudinary for persistence
        //         const uploadResult = await cloudinary.uploader.upload(tempUrl, {
        //             folder: "ai-generations",
        //         });
        //         mediaUrl = uploadResult.secure_url;
        //     }
        //    } catch (err: any) {
        //         console.error("Image generation failed:", err);
        //    }
        // }
        let mediaUrl = "";
        let imageError = null;
        if (generateImage === true || generateImage === "true") {
            try {
                console.log("========== CLOUDFLARE IMAGE GENERATION STARTED ==========");
                // STEP 1: Get Cloudflare credentials
                const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
                const cloudflareToken = process.env.CLOUDFLARE_API_TOKEN;
                if (!accountId || !cloudflareToken) {
                    throw new Error("Cloudflare Account ID or API Token is missing in .env");
                }
                console.log("STEP 1: Cloudflare credentials found.");
                // STEP 2: Generate image using FLUX.1 Schnell
                console.log("STEP 2: Sending request to Cloudflare FLUX...");
                const cloudflareResponse = await axios.post(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/black-forest-labs/flux-1-schnell`, {
                    prompt: imagePrompt || prompt,
                    steps: 4,
                }, {
                    headers: {
                        Authorization: `Bearer ${cloudflareToken}`,
                        "Content-Type": "application/json",
                    },
                    timeout: 120000,
                });
                console.log("STEP 2 SUCCESS: Cloudflare image response received.");
                // STEP 3: Extract Base64 image
                const imageBase64 = cloudflareResponse.data?.result?.image;
                if (!imageBase64) {
                    throw new Error("Cloudflare did not return a generated image.");
                }
                console.log("STEP 3 SUCCESS: Image received in Base64 format.");
                // STEP 4: Convert Base64 into Data URI
                const imageDataUri = `data:image/jpeg;base64,${imageBase64}`;
                // STEP 5: Upload image to Cloudinary
                console.log("STEP 5: Uploading image to Cloudinary...");
                const uploadResult = await cloudinary.uploader.upload(imageDataUri, {
                    folder: "ai-generations",
                });
                if (!uploadResult.secure_url) {
                    throw new Error("Cloudinary upload failed.");
                }
                mediaUrl = uploadResult.secure_url;
                console.log("STEP 5 SUCCESS: Image uploaded to Cloudinary.");
                console.log("Image URL:", mediaUrl);
                console.log("========== IMAGE GENERATION SUCCESS ==========");
            }
            catch (err) {
                imageError =
                    err.response?.data?.errors?.[0]?.message ||
                        err.response?.data?.message ||
                        err.message ||
                        "Cloudflare image generation failed.";
                console.error("========== IMAGE GENERATION FAILED ==========");
                console.error("Image Error:", imageError);
                if (err.response) {
                    console.error("HTTP Status:", err.response.status);
                    console.error("Cloudflare Error:", JSON.stringify(err.response.data, null, 2));
                }
                console.error("========== END IMAGE ERROR ==========");
            }
        }
        // Save generation to DB
        const generation = await Generation.create({
            user: req.user._id,
            prompt,
            content,
            mediaUrl,
            mediaType: mediaUrl ? "image" : undefined,
            tone,
        });
        // res.json(generation);
        res.json({
            ...generation.toObject(),
            imageError,
        });
    }
    catch (error) {
        res.status(500).json({ message: error?.message || "Server error" });
    }
};
// Get generations
// GET /api/posts/generations
export const getGenerations = async (req, res) => {
    try {
        const generations = await Generation.find({ user: req.user._id }).sort({
            createdAt: -1,
        });
        res.json(generations);
    }
    catch (error) {
        res.status(500).json({ message: error?.message || "Server error" });
    }
};
// Get posts
// GET /api/posts
export const getPosts = async (req, res) => {
    try {
        const posts = await Post.find({ user: req.user._id });
        res.json(posts);
    }
    catch (error) {
        res.status(500).json({ message: error?.message || "Server error" });
    }
};
// Schedule post
// POST /api/posts
export const schedulePost = async (req, res) => {
    try {
        const { content, platforms, scheduledFor, status } = req.body;
        // Parse platforms if it comes as a stringified array from FormData
        let parsedPlatforms = platforms;
        if (typeof platforms === "string") {
            try {
                parsedPlatforms = JSON.parse(platforms);
            }
            catch (e) {
                parsedPlatforms = platforms.split(",");
            }
        }
        let mediaUrl = req.body.mediaUrl;
        let mediaType = req.body.mediaType;
        if (req.file) {
            const result = await new Promise((resolve, reject) => {
                const stream = cloudinary.uploader.upload_stream({ resource_type: "auto", folder: "social-scheduler" }, (error, result) => {
                    if (error)
                        reject(error);
                    else
                        resolve(result);
                });
                stream.end(req.file.buffer);
            });
            mediaUrl = result.secure_url;
            mediaType = result.resource_type === "video" ? "video" : "image";
        }
        const post = await Post.create({
            user: req.user._id,
            content,
            platforms: parsedPlatforms,
            mediaUrl,
            mediaType,
            scheduledFor,
            status,
        });
        res.status(201).json(post);
    }
    catch (error) {
        res.status(500).json({ message: error?.message || "Server error" });
    }
};
