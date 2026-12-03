@echo off
echo ============================================
echo Quick Skill Registry Migration Check
echo ============================================
echo.

cd /d %~dp0

echo Checking if skill_pack_metadata has data...
node -e "const https=require('https');const opt={hostname:'qgolznxdfokbggsdmxlu.supabase.co',path:'/rest/v1/skill_pack_metadata?select=count',headers:{apikey:'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFnb2x6bnhkZm9rYmdnc2RteGx1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTEwMjI5ODcsImV4cCI6MjEwNjU5ODk4N30.QhXTKJOawfJhkp5OiZrp_nEKd8FJPDMxvvr4jzQCMl4',Prefer:'count=exact'},timeout:5000};https.get(opt,r=>{let d='';r.on('data',c=>d+=c);r.on('end',()=>{const h=r.headers['content-range'];if(h){const c=h.split('/')[1];console.log('Found '+c+' skill packs');if(c==='8'){console.log('✅ Migration already complete!');}else{console.log('⚠️ Need to complete migration');}}else{console.log('⚠️ Could not check - run SQL manually');}});}).on('error',e=>console.log('⚠️ Connection error:',e.message)).on('timeout',()=>console.log('⚠️ Timeout - check manually'));"

echo.
echo ============================================
echo.
echo If migration is NOT complete, run this SQL in Supabase Dashboard:
echo https://supabase.com/dashboard/project/qgolznxdfokbggsdmxlu/editor
echo.
echo The SQL is in: 
echo d:\Downloads\Ai_OS\packages\supabase\migrations\20261203000001_skill_pack_registry_idempotent.sql
echo.
echo ============================================

pause
