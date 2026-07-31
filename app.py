import base64
import json
import os
import re
from flask import Flask, render_template, request, jsonify, Response
from dotenv import load_dotenv
from groq import Groq

load_dotenv()

app = Flask(__name__)

# Initialize Groq client
groq_api_key = os.getenv("GROQ_API_KEY")
client = Groq(api_key=groq_api_key) if groq_api_key else None

SYSTEM_PROMPT = """You are a precise receipt OCR extraction agent. Analyze the provided receipt image and extract the key data into valid JSON format.

Constraints:
1. Return ONLY pure valid JSON. Do not include markdown formatting (like ```json), commentary, or preambles.
2. Use null for any field that cannot be clearly found on the receipt.
3. Maintain item ordering as listed on the receipt.
4. Keep original currency symbols or standard 3-letter codes if present (e.g., "$", "EUR", "USD").

JSON Structure:
{
  "supermarket_name": string | null,
  "currency": string | null,
  "items": [
    {
      "item": string,
      "price": string
    }
  ],
  "total": string | null,
  "date": string | null
}
"""

def clean_llm_output(text: str):
    """
    Strips out reasoning content wrapped in <think>...</think> tags
    and markdown code block markers (```json ... ```), returning clean text
    and extracted thinking process if present.
    """
    if not text:
        return "", None

    # Extract thinking content if present
    think_match = re.search(r"<think>(.*?)</think>", text, flags=re.DOTALL | re.IGNORECASE)
    thinking_process = think_match.group(1).strip() if think_match else None

    # Remove <think>...</think> section
    cleaned = re.sub(r"<think>.*?</think>", "", text, flags=re.DOTALL | re.IGNORECASE).strip()

    # Remove markdown code fences
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned).strip()

    return cleaned, thinking_process

@app.route("/")
def index():
    has_api_key = bool(os.getenv("GROQ_API_KEY"))
    return render_template("index.html", has_api_key=has_api_key)

@app.route("/api/analyze", methods=["POST"])
def analyze_receipt():
    if not os.getenv("GROQ_API_KEY"):
        return jsonify({"error": "GROQ_API_KEY is not configured in .env file or environment."}), 400

    if "file" not in request.files:
        return jsonify({"error": "No image file provided."}), 400

    file = request.files["file"]
    if file.filename == "":
        return jsonify({"error": "No selected file."}), 400

    model = request.form.get("model", "llama-3.2-11b-vision-preview")
    temperature = float(request.form.get("temperature", 0.2))
    
    try:
        mime_type = file.mimetype or "image/jpeg"
        image_bytes = file.read()
        base64_image = base64.b64encode(image_bytes).decode("utf-8")
        data_url = f"data:{mime_type};base64,{base64_image}"

        # Call Groq Chat Completions API
        completion = client.chat.completions.create(
            model=model,
            messages=[
                {
                    "role": "system",
                    "content": SYSTEM_PROMPT
                },
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "text",
                            "text": "Extract all data from this supermarket receipt."
                        },
                        {
                            "type": "image_url",
                            "image_url": {
                                "url": data_url
                            }
                        }
                    ]
                }
            ],
            temperature=temperature,
            max_completion_tokens=2048,
            top_p=0.95,
            stream=False
        )

        raw_response = completion.choices[0].message.content or ""
        
        # Clean response by removing <think>...</think> and code fences
        cleaned_text, thinking_process = clean_llm_output(raw_response)
        
        parsed_json = None
        try:
            parsed_json = json.loads(cleaned_text)
        except json.JSONDecodeError:
            json_match = re.search(r"\{.*\}", cleaned_text, flags=re.DOTALL)
            if json_match:
                try:
                    parsed_json = json.loads(json_match.group(0))
                except json.JSONDecodeError:
                    parsed_json = None

        return jsonify({
            "success": True,
            "raw_response": raw_response,
            "cleaned_text": cleaned_text,
            "thinking_process": thinking_process,
            "parsed_data": parsed_json,
            "model_used": model
        })

    except Exception as e:
        return jsonify({"error": str(e)}), 500

if __name__ == "__main__":
    app.run(debug=True, host="127.0.0.1", port=5000)
