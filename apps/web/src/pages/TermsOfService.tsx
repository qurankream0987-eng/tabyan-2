import PublicLegalPage from "@/components/legal/PublicLegalPage";
import { Link } from "react-router";
import { publicSupportEmail } from "@/lib/public-contact";
import { COMPANY_INFO } from "@workspace/tabyan-domain";

const updatedAt = "٢ أكتوبر ٢٠٢٦";

export default function TermsOfService() {
  return (
    <PublicLegalPage
      title="الشروط والأحكام"
      metaTitle="الشروط والأحكام | تبيان — استخدام المنصة"
      description="اقرأ شروط استخدام منصة تبيان للتعلّم القرآني والتسميع، ومسؤوليات الحساب والمحتوى، وحدود الخدمة، وبيانات الشركة المشغّلة tibyanquran LLC."
      updatedAt={updatedAt}
    >
      <section>
        <h2 className="font-amiri text-2xl font-bold text-burgundy dark:text-gold">١. نطاق الشروط والجهة المشغّلة</h2>
        <p className="mt-3">
          تنظم هذه الشروط استخدام منصة تبيان للتعلّم القرآني، والدروس، والتقييمات، ومتابعة التقدّم، والتسميع. «تبيان» هو اسم
          الخدمة الظاهر، وتُشغّلها شركة tibyanquran LLC، وعنوانها: <span dir="ltr">1209 Mountain Road Pl NE, Ste N, Albuquerque, New Mexico 87110, United States</span>.
          لم يُحدَّد بعد القانون الحاكم أو الاختصاص القضائي، لذلك هذه نسخة أولية لا تعيّن محكمة بعينها، ويلزم استكمالها قبل اعتمادها.
        </p>
      </section>

      <section>
        <h2 className="font-amiri text-2xl font-bold text-burgundy dark:text-gold">٢. الحساب ومسؤولية المستخدم</h2>
        <ul className="mt-3 list-disc space-y-3 pr-6">
          <li>قدّم معلومات صحيحة ومحدّثة عند إنشاء الحساب، ولا تنتحل صفة شخص آخر.</li>
          <li>حافظ على سرية بيانات الدخول وأبلغ مشغّل الخدمة إذا اشتبهت باستخدام غير مصرّح به.</li>
          <li>استخدم الحساب والميزات التعليمية لأغراضها المقصودة واحترم المعلّمين والطلاب وخصوصيتهم.</li>
          <li>
            يقبل مسار تسجيل الطالب الحالي أعماراً من ٤ إلى ١٠٠ سنة ولا يتضمن خطوة منفصلة لموافقة وليّ الأمر. لم يعتمد المشغّل
            بعد سياسة العمر أو موافقة الولي؛ ولا يُعد هذا الوصف قراراً قانونياً بشأن أهلية القاصرين.
          </li>
          <li>
            التسجيل كمعلم متاح عبر مسار مستقل، لكن ميزات المعلم تظل مقيّدة إلى حين استكمال التقييم المهني واعتماد الحساب.
            لا يتيح التسجيل العام إنشاء حساب مشرف أو مسؤول.
          </li>
        </ul>
      </section>

      <section>
        <h2 className="font-amiri text-2xl font-bold text-burgundy dark:text-gold">٣. طبيعة الخدمة التعليمية</h2>
        <p className="mt-3">
          توفر المنصة أدوات ومواد للتعلّم ومتابعة التلاوة والتقييم. النتائج أو التصحيحات الآلية أدوات مساعدة ولا تضمن مستوى
          تعليمياً أو نتيجة اختبار أو شهادة أو اعتماداً رسمياً، ما لم يُذكر ذلك صراحةً في برنامج محدد.
        </p>
      </section>

      <section>
        <h2 className="font-amiri text-2xl font-bold text-burgundy dark:text-gold">٤. المحتوى والتسجيلات</h2>
        <p className="mt-3">
          تبقى حقوق المستخدم في المحتوى الذي يملكه محفوظة له. وبقدر الحاجة لتشغيل الميزات التي يختارها المستخدم، يسمح المستخدم
          لتبيان باستضافة المحتوى ومعالجته وعرضه للمعلّم أو المراجع المخوّل، بما في ذلك تقييم التسجيلات أو إنشاء نصّ للتسميع.
          يتحمل المستخدم مسؤولية امتلاكه الحق أو الإذن اللازم لرفع أي محتوى.
        </p>
        <p className="mt-3">
          لا تبدأ ميزة التسميع الصوتي إلا باختيار المستخدم لها. ولا ينبغي تسجيل جلسة مباشرة أو مشاركة صوت أو صورة مشارك آخر
          دون الحصول على الموافقات اللازمة. وتوضح تفاصيل معالجة الصوت ومدة الاحتفاظ بالتسجيلات في <Link to="/privacy" className="font-semibold text-burgundy underline underline-offset-4 dark:text-gold">سياسة الخصوصية</Link>.
        </p>
      </section>

      <section>
        <h2 className="font-amiri text-2xl font-bold text-burgundy dark:text-gold">٥. الاستخدامات المحظورة</h2>
        <p className="mt-3">لا يجوز استخدام المنصة من أجل:</p>
        <ul className="mt-3 list-disc space-y-3 pr-6">
          <li>خرق القانون أو انتهاك حقوق الآخرين أو نشر محتوى ضار أو مضلل أو غير مصرّح به.</li>
          <li>التحايل على ضوابط الدخول أو محاولة الوصول إلى بيانات أو حسابات لا تملك صلاحية استخدامها.</li>
          <li>تعطيل الخدمة أو إساءة استخدام ميزاتها أو إرسال ملفات تهدد أمن المستخدمين أو الأنظمة.</li>
          <li>مضايقة مستخدم آخر أو كشف بياناته أو تسجيله دون إذن مناسب.</li>
        </ul>
      </section>

      <section>
        <h2 className="font-amiri text-2xl font-bold text-burgundy dark:text-gold">٦. الإتاحة والتعليق</h2>
        <p className="mt-3">
          قد تتوقف بعض الميزات مؤقتاً للصيانة أو بسبب الشبكة أو مزوّدي الخدمات. لا تتضمن هذه الشروط ضماناً بتوافر متواصل أو
          خالٍ من الأخطاء. يجوز تقييد الوصول عند الاشتباه بإساءة استخدام أو خطر أمني أو مخالفة لهذه الشروط، مع مراعاة الحقوق
          التي لا يجوز استبعادها بموجب القانون المنطبق.
        </p>
      </section>

      <section>
        <h2 className="font-amiri text-2xl font-bold text-burgundy dark:text-gold">٧. الرسوم</h2>
        <p className="mt-3">
          لم يظهر في النسخة التي تمت مراجعتها مسار دفع أو اشتراك داخل التطبيق؛ لذلك لا تحدد هذه الوثيقة سعراً أو تجديداً تلقائياً.
          إذا أضيفت ميزة مدفوعة، فيلزم عرض السعر وشروط الدفع للمستخدم قبل إتمام الشراء.
        </p>
      </section>

      <section>
        <h2 className="font-amiri text-2xl font-bold text-burgundy dark:text-gold">٨. حدود المسؤولية</h2>
        <p className="mt-3">
          إلى الحد الذي يسمح به القانون، لا تضمن تبيان نتائج تعليمية محددة أو استمرار كل ميزة دون انقطاع، ولا تتحمل مسؤولية
          الاستخدام المخالف لهذه الشروط. لا يقصد بهذه الصياغة استبعاد أي حق أو مسؤولية لا يسمح القانون المنطبق باستبعادهما.
        </p>
      </section>

      <section>
        <h2 className="font-amiri text-2xl font-bold text-burgundy dark:text-gold">٩. التواصل والقانون الحاكم</h2>
        <p className="mt-3">
          للتواصل مع الشركة: البريد الإلكتروني{" "}
          <a href={COMPANY_INFO.emailHref} dir="ltr" className="font-semibold text-burgundy underline underline-offset-4 dark:text-gold">{COMPANY_INFO.email}</a>،
          والهاتف <a href={COMPANY_INFO.phoneHref} dir="ltr" className="font-semibold text-burgundy underline underline-offset-4 dark:text-gold">{COMPANY_INFO.displayPhone}</a>.
          لم يُحدَّد نطاق الاختصاص القضائي بعد، ولم نختر قانوناً أو محكمة نيابةً عن المشغّل.
          {publicSupportEmail
            ? <> بريد الدعم العام المعلن هو <a href={`mailto:${publicSupportEmail}`} dir="ltr" className="font-semibold text-burgundy underline underline-offset-4 dark:text-gold">{publicSupportEmail}</a>.</>
            : " لم يُفعّل بريد دعم عام حتى الآن، ولم ننشر عنواناً غير متحقق منه."}
          {" "}راجع <Link to="/support" className="font-semibold text-burgundy underline underline-offset-4 dark:text-gold">صفحة الدعم</Link> لمعرفة مسارات المساعدة المتاحة.
          يجب استكمال البيانات القانونية ومراجعة هذه الشروط قبل اعتمادها أو استخدامها كوثيقة نهائية.
        </p>
      </section>

      <section>
        <h2 className="font-amiri text-2xl font-bold text-burgundy dark:text-gold">١٠. تحديث الشروط</h2>
        <p className="mt-3">
          سيُحدّث تاريخ هذه الصفحة عند تعديل الشروط. استمرار استخدام الخدمة بعد نشر نسخة معدلة يخضع للحقوق والقيود التي يقررها
          القانون المنطبق؛ ولا تحد هذه العبارة من أي حقوق إلزامية للمستخدم.
        </p>
      </section>
    </PublicLegalPage>
  );
}