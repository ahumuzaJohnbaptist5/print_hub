from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('api', '0007_outbox_email'),
    ]

    operations = [
        migrations.AddField(
            model_name='outboxemail',
            name='bcc',
            field=models.TextField(blank=True),
        ),
    ]
