NILESH AI FUND MANAGER — ROUND 190 SERVER PREVIEW PACKAGE

यह पैकेज मौजूदा Round 190 मोबाइल पेपर डैशबोर्ड को Render पर HTTP(S) वेबसाइट के रूप में serve करने के लिए है।

GitHub में अपलोड:
- ZIP को अपने फोन में Extract करें।
- Extract हुए folder की सभी files/folders को GitHub repository के root में अपलोड करें।
- ZIP को अकेले अपलोड न करें; GitHub ZIP को अपने आप extract नहीं करता।
- Commit changes करें।

Render:
- New + > Web Service
- Git provider से वही repository चुनें
- Runtime Docker होना चाहिए (render.yaml भी Docker service बताता है)
- Deploy करें
- Deploy के बाद /health खोलकर JSON में ok:true देखें।

सीमाएँ — बहुत महत्वपूर्ण:
- यह केवल Round 190 static dashboard hosting wrapper है; नया Groww backend नहीं।
- Dashboard में demo/synthetic prices ही हैं; इन्हें live market data न मानें।
- Groww authentication/live feed verified नहीं है।
- Broker order placement implemented नहीं है और disabled ही रहेगा।
- Groww token/API secret/OTP को GitHub, HTML या ZIP में न डालें।
- 30 paper sessions और अलग सुरक्षा समीक्षा से पहले live trading चालू न करें।

फाइलें:
index.html, manifest.webmanifest, icon-192.svg — Round 190 dashboard assets
server.mjs — static HTTP server + health endpoint
package.json — start/check scripts
Dockerfile + render.yaml — Render Docker deployment config
