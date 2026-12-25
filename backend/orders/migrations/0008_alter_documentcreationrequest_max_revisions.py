from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('orders', '0007_supportsettings_documentcreationrequest_and_more'),
    ]

    operations = [
        migrations.AlterField(
            model_name='documentcreationrequest',
            name='max_revisions',
            field=models.IntegerField(default=1),
        ),
    ]
